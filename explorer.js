#!/usr/bin/env node

/**
 * @fileoverview RISC-V Instruction Set Explorer
 * LFX Mentorship Coding Challenge — Summer 2026
 * Author: Praveen Raj Srivastav <praveen24.srivastav@gmail.com>
 *
 * Implements the three challenge tiers:
 *   Tier 1 — Instruction Set Parsing: groups all instructions by extension tag,
 *             prints a summary table, and identifies multi-extension instructions.
 *   Tier 2 — Cross-Reference with ISA Manual: shallow-clones the riscv-isa-manual
 *             repo, scans AsciiDoc sources, and cross-references against instr_dict.json
 *             with normalization to handle naming differences (rv_zba ↔ Zba).
 *   Tier 3 — Bonus: shared-instruction graph across extension pairs + 18 unit tests.
 *
 * Design decisions:
 *   - Zero external dependencies: only Node.js built-ins (fs, path, child_process, url).
 *   - Shallow clone (--depth=1) for the ISA manual avoids downloading full history (~150MB).
 *   - All core logic is exported so explorer.test.js can test each function independently.
 *   - Normalization strips rv_/rv32_/rv64_ prefixes so both naming styles compare correctly.
 *   - Normalization limitations are documented in README under "Design Decisions".
 *
 * Usage:
 *   node explorer.js          # Run full explorer (Tier 1 + 2 + 3)
 *   node explorer.test.js     # Run unit tests (18 tests, 0 failures expected)
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { execSync } from 'child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// ─────────────────────────────────────────────
// CONSTANTS
// ─────────────────────────────────────────────

/** GitHub URL for the official RISC-V ISA manual repository. */
const ISA_MANUAL_REPO = 'https://github.com/riscv/riscv-isa-manual.git';

/** Local directory where the ISA manual is cloned. */
const ISA_MANUAL_DIR = path.join(__dirname, 'riscv-isa-manual');

/** Consistent output width for tables and section dividers. */
const REPORT_WIDTH = 65;

/**
 * Returns a horizontal divider line of the desired glyph.
 * Keeps table formatting consistent across reports.
 * @param {string} glyph - Single character used to draw the line.
 */
function divider(glyph = '─') {
  return glyph.repeat(REPORT_WIDTH);
}

/**
 * Valid single-letter RISC-V base ISA extension names.
 * Only these single uppercase letters are valid extension identifiers.
 * @type {RegExp}
 */
const SINGLE_LETTER_EXTENSIONS = /^[IMAFHDQCVG]$/;

/**
 * Known RISC-V multi-letter extension prefixes.
 * Z* — standard Z extensions (Zba, Zbb, Zicsr, Zvk, etc.)
 * Ss*, Sv*, Sm*, Sh* — supervisor/machine-level extensions
 * @type {Set<string>}
 */
const KNOWN_EXTENSION_PREFIXES = new Set([
  'Za', 'Zb', 'Zc', 'Zd', 'Zf', 'Zi', 'Zk', 'Zm', 'Zs', 'Zv',
  'Ss', 'Sv', 'Sm', 'Sh', 'Sc', 'Sl', 'Sn',
]);

/**
 * Words that superficially resemble extension names but are not.
 * Includes author surnames and common English words found in AsciiDoc documents.
 * @type {Set<string>}
 */
const EXCLUDE_WORDS = new Set([
  // Author surnames in ISA manual contributor lists
  'Scheid', 'Schmidt', 'Shaked', 'Shanbhogue', 'Scott',
  'Zabrocki', 'Zandijk', 'Zhang', 'Zhao', 'Zhou',
  'Zimmer', 'Zack', 'Zane', 'Zara', 'Zint', 'Zinc',
  // Common English words matching extension-like patterns
  'Shadow', 'Should', 'Shall', 'Since', 'Such',
  'Zero', 'Zone', 'Zoom',
  'The', 'This', 'That', 'These', 'Those', 'There', 'Their', 'Then',
  // Ambiguous short tokens
  'Zpm', 'Smm',
]);

// ─────────────────────────────────────────────
// UTILS
// ─────────────────────────────────────────────

/**
 * Reads and parses a JSON file from disk.
 *
 * @param {string} filePath - Absolute or relative path to the JSON file.
 * @returns {Object} Parsed JSON object.
 * @throws {Error} If the file does not exist or contains invalid JSON.
 */
function loadJSON(filePath) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`File not found: ${filePath}`);
  }
  const raw = fs.readFileSync(filePath, 'utf-8');
  try {
    return JSON.parse(raw);
  } catch (err) {
    throw new Error(`Invalid JSON in ${filePath}: ${err.message}`);
  }
}

/**
 * Normalizes a RISC-V extension name to a canonical lowercase form for comparison.
 *
 * Handles two primary naming conventions used across the RISC-V ecosystem:
 *   - riscv-opcodes style: rv_zba, rv_i, rv64_zba  → zba, i, zba
 *   - ISA manual style:    Zba, I, A, Zicsr         → zba, i, a, zicsr
 *
 * Strips the rv_/rv32_/rv64_ prefix, removes remaining underscores,
 * and lowercases the result so both styles map to the same canonical key.
 * Architecture-specific variants (rv32_zknd, rv64_zba) normalize the same
 * as their base names (zknd, zba), which is intentional — the cross-reference
 * reports them as "JSON only" to highlight that the manual uses base names only.
 *
 * @param {string} name - Extension name in any supported format.
 * @returns {string} Normalized lowercase extension name without prefix or underscores.
 *
 * @example
 * normalizeExtensionName('rv_zba')    // → 'zba'
 * normalizeExtensionName('rv64_zba')  // → 'zba'
 * normalizeExtensionName('Zba')       // → 'zba'
 * normalizeExtensionName('rv_i')      // → 'i'
 * normalizeExtensionName('I')         // → 'i'
 */
function normalizeExtensionName(name) {
  return name
    .replace(/^rv(?:32|64)?_/, '') // strip rv_, rv32_, rv64_ prefix
    .replace(/_/g, '')              // remove any remaining underscores
    .toLowerCase();                 // normalize case
}

/**
 * Determines whether a candidate string extracted from AsciiDoc is a RISC-V extension name.
 *
 * Uses a small filter to reduce false positives:
 *   1. Rejects strings in the EXCLUDE_WORDS blocklist (author names, common words).
 *   2. Accepts single uppercase letters matching the base ISA set (I, M, A, F, D, Q, C, V, H, G).
 *   3. Accepts multi-letter names (≥3 chars) starting with a known extension prefix.
 *
 * Note: some ambiguous names may still pass through. The README documents this
 * under "Normalization transparency".
 *
 * @param {string} name - Candidate extension name extracted from AsciiDoc source.
 * @returns {boolean} True if the name is likely a valid RISC-V extension identifier.
 */
function isLikelyExtension(name) {
  if (!name || name.length < 1) return false;
  if (EXCLUDE_WORDS.has(name)) return false;

  // Single uppercase letter: valid base ISA extension
  if (SINGLE_LETTER_EXTENSIONS.test(name)) return true;

  // Multi-letter: must start with a known extension prefix
  if (name.length >= 3) {
    for (const prefix of KNOWN_EXTENSION_PREFIXES) {
      if (name.startsWith(prefix)) return true;
    }
  }

  return false;
}

// ─────────────────────────────────────────────
// TIER 1: INSTRUCTION SET PARSING
// ─────────────────────────────────────────────

/**
 * Parses instr_dict.json and groups instructions by extension tag.
 *
 * Each entry in instr_dict.json has an `extension` array. This function
 * inverts that mapping: for each extension tag, it collects all instructions
 * that belong to it. Instructions belonging to more than one extension are
 * tracked separately in multiExtensionInstrs.
 *
 * Edge cases handled:
 *   - Missing or non-array `extension` field → treated as empty, instruction skipped
 *   - Empty or non-string extension tag values → skipped
 *   - Empty instr_dict → returns empty Map and empty array without error
 *
 * @param {string} instrDictPath - Absolute path to instr_dict.json.
 * @returns {{
 *   extensionMap: Map<string, Array<{mnemonic: string, data: Object}>>,
 *   multiExtensionInstrs: Array<{mnemonic: string, extensions: string[]}>,
 *   instrDict: Object
 * }} Parsed data structures for use by downstream functions.
 *
 * @example
 * const { extensionMap, multiExtensionInstrs } = parseInstrDict('/path/to/instr_dict.json');
 * console.log(extensionMap.get('rv_i').length); // number of rv_i instructions
 * console.log(multiExtensionInstrs[0]);         // { mnemonic: 'ANDN', extensions: [...] }
 */
export function parseInstrDict(instrDictPath) {
  const instrDict = loadJSON(instrDictPath);

  /** @type {Map<string, Array<{mnemonic: string, data: Object}>>} */
  const extensionMap = new Map();

  /** @type {Array<{mnemonic: string, extensions: string[]}>} */
  const multiExtensionInstrs = [];

  for (const [mnemonic, data] of Object.entries(instrDict)) {
    const rawExtensions = Array.isArray(data.extension) ? data.extension : [];
    const extensions = rawExtensions.filter(
      (ext) => typeof ext === 'string' && ext.trim() !== ''
    );

    // Normalize extensions upfront so we don't repeat checks.

    if (extensions.length > 1) {
      multiExtensionInstrs.push({
        mnemonic,
        extensions,
      });
    }

    for (const ext of extensions) {
      if (!extensionMap.has(ext)) {
        extensionMap.set(ext, []);
      }
      extensionMap.get(ext).push({ mnemonic: mnemonic.toUpperCase(), data });
    }
  }

  return { extensionMap, multiExtensionInstrs, instrDict };
}

/**
 * Prints a formatted summary table of RISC-V extensions and instruction counts.
 *
 * Extensions are sorted alphabetically by tag name. Each row shows the extension
 * tag, total instruction count, and one representative mnemonic.
 * A footer row shows aggregate totals across all extensions.
 *
 * @param {Map<string, Array<{mnemonic: string, data: Object}>>} extensionMap
 *   Map from extension tag to instruction list, as returned by parseInstrDict.
 * @returns {void}
 */
export function printSummaryTable(extensionMap) {
  console.log('\n' + divider('═'));
  console.log('  TIER 1: RISC-V Extension Summary Table');
  console.log(divider('═'));
  console.log(
    `  ${'Extension Tag'.padEnd(28)} ${'Count'.padEnd(8)} ${'Example Mnemonic'}`
  );
  console.log(divider());

  const sorted = [...extensionMap.entries()].sort(([a], [b]) =>
    a.localeCompare(b)
  );

  for (const [ext, instrs] of sorted) {
    const example = instrs[0]?.mnemonic || 'N/A';
    console.log(
      `  ${ext.padEnd(28)} ${String(instrs.length).padEnd(8)} ${example}`
    );
  }

  const totalInstructions = [...extensionMap.values()].reduce(
    (sum, v) => sum + v.length,
    0
  );

  console.log(divider());
  console.log(`  Total extensions:    ${extensionMap.size}`);
  console.log(`  Total instructions:  ${totalInstructions}`);
  console.log(divider('═') + '\n');
}

/**
 * Prints instructions that belong to more than one RISC-V extension.
 *
 * Multi-extension membership is common in cryptography extensions where
 * composite extension groups (e.g. rv_zk, rv_zkn) include all instructions
 * from their constituent sub-extensions (e.g. rv_zknh, rv_zbkb).
 *
 * @param {Array<{mnemonic: string, extensions: string[]}>} multiExtensionInstrs
 *   Array of multi-extension instructions, as returned by parseInstrDict.
 * @returns {void}
 */
export function printMultiExtensionInstrs(multiExtensionInstrs) {
  console.log(divider());
  console.log('  Instructions belonging to MORE THAN ONE extension:');
  console.log(divider());

  if (multiExtensionInstrs.length === 0) {
    console.log('  None found.\n');
    return;
  }

  for (const { mnemonic, extensions } of multiExtensionInstrs) {
    console.log(`  ${mnemonic.toUpperCase().padEnd(20)} → ${extensions.join(', ')}`);
  }

  console.log(`\n  Total: ${multiExtensionInstrs.length} instructions\n`);
}

// ─────────────────────────────────────────────
// TIER 2: CROSS-REFERENCE WITH ISA MANUAL
// ─────────────────────────────────────────────

/**
 * Clones or updates the official RISC-V ISA manual repository.
 *
 * Uses a shallow clone (--depth=1) to avoid downloading the full git history,
 * which reduces first-run time significantly (~150MB saved).
 * On subsequent runs, attempts a git pull; if it fails (e.g. offline),
 * the existing local copy is used without error.
 *
 * @returns {void}
 * @throws {Error} If the initial clone fails (git not installed or no internet).
 */
export function fetchISAManual() {
  if (fs.existsSync(ISA_MANUAL_DIR)) {
    console.log('  ℹ ISA manual already cloned, pulling latest...');
    try {
      execSync('git pull', { cwd: ISA_MANUAL_DIR, stdio: 'pipe' });
    } catch {
      console.log('  ⚠ Pull failed, using existing copy.');
    }
  } else {
    console.log('  ↓ Cloning RISC-V ISA manual (shallow clone, --depth=1)...');
    execSync(
      `git clone --depth=1 ${ISA_MANUAL_REPO} "${ISA_MANUAL_DIR}"`,
      { stdio: 'pipe' }
    );
    console.log('  ✓ Cloned successfully.\n');
  }
}

/**
 * Scans all AsciiDoc source files in the ISA manual for RISC-V extension names.
 *
 * We apply three patterns to each .adoc/.asc file found under src/:
 *   1. "the X extension" pattern — captures single-letter base ISA names (M, A, F, etc.)
 *   2. Z* / Ss* / Sv* / Sm* prefix pattern — captures standard multi-letter extensions
 *   3. rv_* pattern — captures riscv-opcodes style names (rv_zba, rv_i, etc.)
 *
 * Results from patterns 1 and 2 are passed through isLikelyExtension() to reduce
 * false positives. Pattern 3 results are added directly since rv_* is unambiguous.
 *
 * Unreadable files and directories are silently skipped rather than crashing.
 *
 * @param {string} manualDir - Path to the cloned riscv-isa-manual directory.
 * @returns {Set<string>} Set of all extension names found in the manual sources.
 */
export function extractExtensionsFromManual(manualDir) {
  const srcDir = path.join(manualDir, 'src');
  if (!fs.existsSync(srcDir)) {
    console.warn('  ⚠ ISA manual src/ directory not found.');
    return new Set();
  }

  /** @type {Set<string>} */
  const foundExtensions = new Set();

  const patterns = [
    // Pattern 1: "the M extension" — single-letter base ISA
    /\b(?:the\s+)?([A-Z][a-z0-9]{0,3})\s+extension\b/g,
    // Pattern 2: Multi-letter Z/Ss/Sv/Sm extensions
    /\b(Z[a-z]{2,}|Ss[a-z]+|Sv[a-z0-9]+|Sm[a-z]+|Sh[a-z]+|Sn[a-z]+)\b/g,
  ];

  /**
   * Scans a single AsciiDoc file for extension name references.
   * @param {string} filePath - Path to the .adoc or .asc file.
   */
  function scanFile(filePath) {
    let content;
    try {
      content = fs.readFileSync(filePath, 'utf-8');
    } catch {
      return; // Skip unreadable files gracefully
    }

    // Apply named-extension patterns with false-positive filtering
    for (const pattern of patterns) {
      const re = new RegExp(pattern.source, pattern.flags);
      let match;
      while ((match = re.exec(content)) !== null) {
        const name = match[1];
        if (isLikelyExtension(name)) {
          foundExtensions.add(name);
        }
      }
    }

  // rv_* style — unambiguous enough to accept directly
    const rvPattern = /\brv_([a-z][a-z0-9_]*)\b/g;
    let match;
    while ((match = rvPattern.exec(content)) !== null) {
      if (match[1].length >= 1) {
        foundExtensions.add('rv_' + match[1]);
      }
    }
  }

  /**
   * Recursively walks a directory tree, calling scanFile on each .adoc/.asc file.
   * @param {string} dir - Directory to walk.
   */
  function walkDir(dir) {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return; // Skip unreadable directories gracefully
    }

    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walkDir(fullPath);
      } else if (
        entry.isFile() &&
        (entry.name.endsWith('.adoc') || entry.name.endsWith('.asc'))
      ) {
        scanFile(fullPath);
      }
    }
  }

  walkDir(srcDir);
  return foundExtensions;
}

/**
 * Cross-references RISC-V extension names between instr_dict.json and the ISA manual.
 *
 * The two sources use different naming conventions:
 *   - instr_dict.json: rv_zba, rv_i, rv64_zba  (riscv-opcodes style)
 *   - ISA manual:      Zba, I, A               (ratified spec style)
 *
 * Both are normalized via normalizeExtensionName() before comparison.
 * rv_zba and Zba both normalize to "zba" and are classified as a match.
 *
 * Architecture-specific variants (rv32_zknd, rv64_zba) normalize the same as
 * their base names. If the manual only references the base name, the variant
 * will appear as "JSON only" — this is expected and documented behavior.
 *
 * @param {Map<string, Array>} extensionMap - Extension map from parseInstrDict.
 * @param {Set<string>} manualExtensions - Extension names from extractExtensionsFromManual.
 * @returns {{
 *   matched: Array<{json: string, manual: string}>,
 *   jsonOnly: string[],
 *   manualOnly: string[]
 * }} Three-way classification of extension names.
 */
export function crossReference(extensionMap, manualExtensions) {
  /** @type {Map<string, string>} normalizedKey → original JSON tag */
  const jsonNormalized = new Map();
  for (const ext of extensionMap.keys()) {
    jsonNormalized.set(normalizeExtensionName(ext), ext);
  }

  /** @type {Map<string, string>} normalizedKey → original manual name */
  const manualNormalized = new Map();
  for (const ext of manualExtensions) {
    manualNormalized.set(normalizeExtensionName(ext), ext);
  }

  const matched = [];
  const jsonOnly = [];
  const manualOnly = [];

  for (const [norm, orig] of jsonNormalized) {
    if (manualNormalized.has(norm)) {
      matched.push({ json: orig, manual: manualNormalized.get(norm) });
    } else {
      jsonOnly.push(orig);
    }
  }

  for (const [norm, orig] of manualNormalized) {
    if (!jsonNormalized.has(norm)) {
      manualOnly.push(orig);
    }
  }

  return { matched, jsonOnly, manualOnly };
}

/**
 * Prints the cross-reference report comparing instr_dict.json against the ISA manual.
 *
 * Three sections are printed:
 *   ✓ MATCHED     — extensions present in both sources (names agree after normalization)
 *   ✗ JSON only   — in instr_dict.json but absent from the manual
 *                   (typically architecture-specific variants: rv32_*, rv64_*)
 *   ✗ Manual only — mentioned in the manual but absent from instr_dict.json
 *                   (typically newer extensions not yet added to riscv-opcodes)
 *
 * @param {{
 *   matched: Array<{json: string, manual: string}>,
 *   jsonOnly: string[],
 *   manualOnly: string[]
 * }} crossRefResult - Result object from crossReference().
 * @returns {void}
 */
export function printCrossReferenceReport({ matched, jsonOnly, manualOnly }) {
  console.log(divider('═'));
  console.log('  TIER 2: Cross-Reference Report (instr_dict.json vs ISA Manual)');
  console.log(divider('═'));

  const matchedSorted = [...matched].sort((a, b) => a.json.localeCompare(b.json));
  console.log(`\n  ✓ MATCHED (in both sources): ${matched.length}`);
  console.log(divider());
  for (const { json, manual } of matchedSorted.slice(0, 20)) {
    console.log(`  ${json.padEnd(25)} ↔  ${manual}`);
  }
  if (matched.length > 20) {
    console.log(`  ... and ${matched.length - 20} more`);
  }

  console.log(`\n  ✗ In instr_dict.json ONLY (not in manual): ${jsonOnly.length}`);
  console.log(divider());
  console.log('  Note: many are architecture-specific variants (rv32_*, rv64_*)');
  for (const ext of [...jsonOnly].sort().slice(0, 15)) {
    console.log(`  ${ext}`);
  }
  if (jsonOnly.length > 15) console.log(`  ... and ${jsonOnly.length - 15} more`);

  console.log(`\n  ✗ In ISA Manual ONLY (not in instr_dict.json): ${manualOnly.length}`);
  console.log(divider());
  console.log('  Note: often newer extensions not yet added to riscv-opcodes');
  for (const ext of [...manualOnly].sort().slice(0, 15)) {
    console.log(`  ${ext}`);
  }
  if (manualOnly.length > 15) console.log(`  ... and ${manualOnly.length - 15} more`);

  console.log('\n' + divider('═'));
  console.log('  SUMMARY');
  console.log(divider());
  console.log(`  Matched:       ${matched.length}`);
  console.log(`  JSON only:     ${jsonOnly.length}`);
  console.log(`  Manual only:   ${manualOnly.length}`);
  console.log(divider('═') + '\n');
}

// ─────────────────────────────────────────────
// TIER 3 BONUS: Shared Instruction Graph
// ─────────────────────────────────────────────

/**
 * Builds an undirected weighted graph of extensions sharing instructions.
 *
 * For each instruction belonging to N extensions, N*(N-1)/2 undirected edges
 * are recorded — one for every unique pair of those extensions. Edge weight
 * is the number of instructions the pair shares.
 *
 * Edge keys use the format "extA---extB" where extA < extB lexicographically,
 * ensuring each pair is represented exactly once regardless of iteration order.
 *
 * This structure is useful for visualizing extension overlap, particularly in
 * the cryptography extensions where composite groups (Zk, Zkn, Zks) share
 * many instructions with their constituent sub-extensions.
 *
 * @param {Object} instrDict - Raw instruction dictionary from instr_dict.json.
 * @returns {Map<string, number>} Undirected edge map: "extA---extB" → shared count.
 *
 * @example
 * const edges = buildSharedInstructionGraph(instrDict);
 * edges.get('rv_zk---rv_zkn'); // → 15 (rv_zk and rv_zkn share 15 instructions)
 */
export function buildSharedInstructionGraph(instrDict) {
  /** @type {Map<string, number>} */
  const edges = new Map();

  for (const [, data] of Object.entries(instrDict)) {
    const exts = Array.isArray(data.extension) ? data.extension : [];
    if (exts.length < 2) continue;

    for (let i = 0; i < exts.length; i++) {
      for (let j = i + 1; j < exts.length; j++) {
        // Lexicographic sort ensures consistent key for each pair
        const key = [exts[i], exts[j]].sort().join('---');
        edges.set(key, (edges.get(key) || 0) + 1);
      }
    }
  }

  return edges;
}

/**
 * Prints the shared-instruction graph as a sorted text bar chart.
 *
 * Extension pairs are sorted by shared count (descending). Each row shows
 * both extension names and a bar visualization (█ characters) proportional
 * to the shared count, capped at 20 characters wide.
 *
 * @param {Map<string, number>} edges - Edge map from buildSharedInstructionGraph.
 * @returns {void}
 */
export function printGraph(edges) {
  console.log(divider('═'));
  console.log('  TIER 3 BONUS: Extensions Sharing Instructions (Graph)');
  console.log(divider('═'));

  if (edges.size === 0) {
    console.log('  No shared instructions found between extensions.\n');
    return;
  }

  const sorted = [...edges.entries()].sort(([, a], [, b]) => b - a);

  console.log(`  ${'Extension A'.padEnd(22)} ${'Extension B'.padEnd(22)} Shared`);
  console.log(divider());

  for (const [key, count] of sorted) {
    const [a, b] = key.split('---');
    const bar = '█'.repeat(Math.min(count, 20));
    console.log(`  ${a.padEnd(22)} ${b.padEnd(22)} ${count} ${bar}`);
  }

  console.log(divider());
  console.log(`  Total connected pairs: ${edges.size}\n`);
}

// ─────────────────────────────────────────────
// MAIN
// ─────────────────────────────────────────────

/**
 * Entry point — runs all three tiers sequentially and prints results to stdout.
 *
 * Tier 2 errors (git not available, no internet) are caught and reported
 * without terminating the process, so Tiers 1 and 3 always complete.
 *
 * @returns {Promise<void>}
 */
async function main() {
  const instrDictPath = path.join(__dirname, '..', 'src', 'instr_dict.json');

  if (!fs.existsSync(instrDictPath)) {
    console.error(`  ✗ instr_dict.json not found at: ${instrDictPath}`);
    console.error('  Ensure you run this from inside the risc-v-explorer/ directory.');
    process.exit(1);
  }

  console.log('\n  RISC-V Instruction Set Explorer');
  console.log('  LFX Mentorship Coding Challenge — Praveen Raj Srivastav\n');

  // ── Tier 1 ──
  console.log('  Running Tier 1: Instruction Set Parsing...');
  const { extensionMap, multiExtensionInstrs, instrDict } = parseInstrDict(instrDictPath);
  printSummaryTable(extensionMap);
  printMultiExtensionInstrs(multiExtensionInstrs);

  // ── Tier 2 ──
  console.log('  Running Tier 2: Cross-Reference with ISA Manual...\n');
  try {
    fetchISAManual();
    const manualExtensions = extractExtensionsFromManual(ISA_MANUAL_DIR);
    const crossRefResult = crossReference(extensionMap, manualExtensions);
    printCrossReferenceReport(crossRefResult);
  } catch (err) {
    console.error(`  ✗ Tier 2 failed: ${err.message}`);
    console.error('  Ensure git is installed and you have internet access.\n');
  }

  // ── Tier 3 ──
  console.log('  Running Tier 3: Shared Instruction Graph...');
  const edges = buildSharedInstructionGraph(instrDict);
  printGraph(edges);
}

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});