#!/usr/bin/env node

/**
 * RISC-V Instruction Set Explorer
 * LFX Mentorship Coding Challenge
 * Author: Praveen Raj Srivastav
 *
 * Tier 1: Instruction Set Parsing
 * Tier 2: Cross-Reference with ISA Manual
 * Tier 3: Unit Tests + Visual Graph (see graph.js and explorer.test.js)
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { execSync } from 'child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// ─────────────────────────────────────────────
// UTILS
// ─────────────────────────────────────────────

function loadJSON(filePath) {
  const raw = fs.readFileSync(filePath, 'utf-8');
  return JSON.parse(raw);
}

function normalizeExtensionName(name) {
  // Normalize rv_zba → Zba, rv_i → I, rv_a → A etc.
  return name
    .replace(/^rv_/, '')           // remove rv_ prefix
    .replace(/_/g, '')             // remove remaining underscores
    .replace(/^(.)/, (c) => c.toUpperCase()); // capitalize first letter
}

// ─────────────────────────────────────────────
// TIER 1: INSTRUCTION SET PARSING
// ─────────────────────────────────────────────

export function parseInstrDict(instrDictPath) {
  const instrDict = loadJSON(instrDictPath);

  // Group instructions by extension tag
  const extensionMap = new Map(); // extensionTag → [{ mnemonic, data }]
  const multiExtensionInstrs = [];

  for (const [mnemonic, data] of Object.entries(instrDict)) {
    const extensions = data.extension || [];

    if (extensions.length > 1) {
      multiExtensionInstrs.push({ mnemonic, extensions });
    }

    for (const ext of extensions) {
      if (!extensionMap.has(ext)) {
        extensionMap.set(ext, []);
      }
      extensionMap.get(ext).push({ mnemonic, data });
    }
  }

  return { extensionMap, multiExtensionInstrs, instrDict };
}

export function printSummaryTable(extensionMap) {
  console.log('\n' + '═'.repeat(65));
  console.log('  TIER 1: RISC-V Extension Summary Table');
  console.log('═'.repeat(65));
  console.log(
    `  ${'Extension Tag'.padEnd(28)} ${'Count'.padEnd(8)} ${'Example Mnemonic'}`
  );
  console.log('─'.repeat(65));

  // Sort by extension tag name
  const sorted = [...extensionMap.entries()].sort(([a], [b]) =>
    a.localeCompare(b)
  );

  for (const [ext, instrs] of sorted) {
    const example = instrs[0]?.mnemonic?.toUpperCase() || 'N/A';
    console.log(
      `  ${ext.padEnd(28)} ${String(instrs.length).padEnd(8)} ${example}`
    );
  }

  console.log('─'.repeat(65));
  console.log(`  Total extensions: ${extensionMap.size}`);
  console.log(
    `  Total instructions: ${[...extensionMap.values()].reduce(
      (sum, v) => sum + v.length,
      0
    )}`
  );
  console.log('═'.repeat(65) + '\n');
}

export function printMultiExtensionInstrs(multiExtensionInstrs) {
  console.log('─'.repeat(65));
  console.log('  Instructions belonging to MORE THAN ONE extension:');
  console.log('─'.repeat(65));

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

const ISA_MANUAL_REPO = 'https://github.com/riscv/riscv-isa-manual.git';
const ISA_MANUAL_DIR = path.join(__dirname, 'riscv-isa-manual');

export function fetchISAManual() {
  if (fs.existsSync(ISA_MANUAL_DIR)) {
    console.log('  ℹ ISA manual already cloned, pulling latest...');
    try {
      execSync('git pull', { cwd: ISA_MANUAL_DIR, stdio: 'pipe' });
    } catch {
      console.log('  ⚠ Pull failed, using existing copy.');
    }
  } else {
    console.log('  ↓ Cloning RISC-V ISA manual (shallow)...');
    execSync(
      `git clone --depth=1 ${ISA_MANUAL_REPO} "${ISA_MANUAL_DIR}"`,
      { stdio: 'pipe' }
    );
    console.log('  ✓ Cloned successfully.\n');
  }
}

export function extractExtensionsFromManual(manualDir) {
  const srcDir = path.join(manualDir, 'src');
  if (!fs.existsSync(srcDir)) {
    console.warn('  ⚠ ISA manual src/ directory not found.');
    return new Set();
  }

  const foundExtensions = new Set();

  // Extension name patterns in AsciiDoc:
  // Zba, Zbb, M, A, F, D, V, H, C, Zicsr, Svnapot, Smstateen, etc.
  // rv_zba style also appears occasionally
  const patterns = [
    // Standard single-letter: "the M extension", "the A extension"
    /\b(the\s+)?([A-Z][a-z0-9]{0,3})\s+extension/g,
    // Z/S/Sm/Ss/Sv prefixed multi-letter
    /\b(Z[a-z]{2,}|Ss[a-z]+|Sv[a-z0-9]+|Sm[a-z]+|Sh[a-z]+|Sn[a-z]+|Sc[a-z]+|Sl[a-z]+)\b/g,
    // rv_ style references
    /\brv_([a-z_]+)\b/g,
  ];

  // Known RISC-V extension prefixes — used to filter false positives
  const KNOWN_PREFIXES = new Set([
    'Z', 'Zb', 'Zc', 'Zf', 'Zi', 'Zk', 'Zm', 'Zs', 'Zv',
    'Ss', 'Sv', 'Sm', 'Sh', 'Sc', 'Sl', 'Sn',
  ]);

  // Common English words / author names to exclude
  const EXCLUDE_WORDS = new Set([
    'Should', 'Shadow', 'Scott', 'Schmidt', 'Shaked', 'Shanbhogue',
    'Smcsrind', 'Sscsrind', 'Zabrocki', 'Zandijk', 'Zhang', 'Zhao',
    'Zhou', 'Zimmer', 'Zint', 'Zinc', 'Zack', 'Zane', 'Zara',
    'The', 'This', 'That', 'These', 'Those', 'There', 'Their',
  ]);

  function isLikelyExtension(name) {
    if (!name || name.length < 1) return false;
    if (EXCLUDE_WORDS.has(name)) return false;
    // Single uppercase letters are valid base ISA names (I, M, A, F, D, Q, C, V, H)
    if (/^[IMAFHDQCVG]$/.test(name)) return true;
    // Multi-letter must start with known extension prefix
    if (name.length >= 3) {
      for (const prefix of KNOWN_PREFIXES) {
        if (name.startsWith(prefix)) return true;
      }
    }
    return false;
  }

  function scanFile(filePath) {
    const content = fs.readFileSync(filePath, 'utf-8');

    // Pattern 1 & 2: named extensions
    for (const pattern of patterns.slice(0, 2)) {
      let match;
      const re = new RegExp(pattern.source, pattern.flags);
      while ((match = re.exec(content)) !== null) {
        const name = match[2] || match[1];
        if (isLikelyExtension(name)) {
          foundExtensions.add(name);
        }
      }
    }

    // Pattern 3: rv_ style
    const rvPattern = /\brv_([a-z_]+)\b/g;
    let match;
    while ((match = rvPattern.exec(content)) !== null) {
      foundExtensions.add('rv_' + match[1]);
    }
  }

  function walkDir(dir) {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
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

export function crossReference(extensionMap, manualExtensions) {
  // Normalize both sets for comparison
  // instr_dict uses: rv_zba, rv_i, rv_a etc.
  // manual uses: Zba, I, A, M etc.

  const jsonExts = new Set(extensionMap.keys());

  // Build normalized lookup: normalizedName → original json key
  const jsonNormalized = new Map();
  for (const ext of jsonExts) {
    jsonNormalized.set(normalizeExtensionName(ext).toLowerCase(), ext);
  }

  // Build normalized lookup for manual
  const manualNormalized = new Map();
  for (const ext of manualExtensions) {
    const norm = normalizeExtensionName(ext).toLowerCase();
    manualNormalized.set(norm, ext);
  }

  const matched = [];
  const jsonOnly = [];
  const manualOnly = [];

  // Find matches
  for (const [norm, orig] of jsonNormalized) {
    if (manualNormalized.has(norm)) {
      matched.push({ json: orig, manual: manualNormalized.get(norm) });
    } else {
      jsonOnly.push(orig);
    }
  }

  // Find manual-only
  for (const [norm, orig] of manualNormalized) {
    if (!jsonNormalized.has(norm)) {
      manualOnly.push(orig);
    }
  }

  return { matched, jsonOnly, manualOnly };
}

export function printCrossReferenceReport({ matched, jsonOnly, manualOnly }) {
  console.log('═'.repeat(65));
  console.log('  TIER 2: Cross-Reference Report (instr_dict.json vs ISA Manual)');
  console.log('═'.repeat(65));

  console.log(`\n  ✓ MATCHED (in both sources): ${matched.length}`);
  console.log('─'.repeat(65));
  for (const { json, manual } of matched.slice(0, 20)) {
    console.log(`  ${json.padEnd(25)} ↔  ${manual}`);
  }
  if (matched.length > 20) {
    console.log(`  ... and ${matched.length - 20} more`);
  }

  console.log(`\n  ✗ In instr_dict.json ONLY (not in manual): ${jsonOnly.length}`);
  console.log('─'.repeat(65));
  for (const ext of jsonOnly.slice(0, 15)) {
    console.log(`  ${ext}`);
  }
  if (jsonOnly.length > 15) console.log(`  ... and ${jsonOnly.length - 15} more`);

  console.log(`\n  ✗ In ISA Manual ONLY (not in instr_dict.json): ${manualOnly.length}`);
  console.log('─'.repeat(65));
  for (const ext of manualOnly.slice(0, 15)) {
    console.log(`  ${ext}`);
  }
  if (manualOnly.length > 15) console.log(`  ... and ${manualOnly.length - 15} more`);

  console.log('\n' + '═'.repeat(65));
  console.log('  SUMMARY');
  console.log('─'.repeat(65));
  console.log(`  Matched:       ${matched.length}`);
  console.log(`  JSON only:     ${jsonOnly.length}`);
  console.log(`  Manual only:   ${manualOnly.length}`);
  console.log('═'.repeat(65) + '\n');
}

// ─────────────────────────────────────────────
// TIER 3 BONUS: Visual Graph (text-based)
// ─────────────────────────────────────────────

export function buildSharedInstructionGraph(instrDict) {
  // Find extensions that share at least one instruction
  const edges = new Map(); // "extA---extB" → shared count

  for (const [, data] of Object.entries(instrDict)) {
    const exts = data.extension || [];
    if (exts.length > 1) {
      for (let i = 0; i < exts.length; i++) {
        for (let j = i + 1; j < exts.length; j++) {
          const key = [exts[i], exts[j]].sort().join('---');
          edges.set(key, (edges.get(key) || 0) + 1);
        }
      }
    }
  }

  return edges;
}

export function printGraph(edges) {
  console.log('═'.repeat(65));
  console.log('  TIER 3 BONUS: Extensions Sharing Instructions (Graph)');
  console.log('═'.repeat(65));

  if (edges.size === 0) {
    console.log('  No shared instructions found between extensions.\n');
    return;
  }

  // Sort by shared count descending
  const sorted = [...edges.entries()].sort(([, a], [, b]) => b - a);

  console.log(`  ${'Extension A'.padEnd(22)} ${'Extension B'.padEnd(22)} Shared`);
  console.log('─'.repeat(65));
  for (const [key, count] of sorted) {
    const [a, b] = key.split('---');
    const bar = '█'.repeat(Math.min(count, 20));
    console.log(`  ${a.padEnd(22)} ${b.padEnd(22)} ${count} ${bar}`);
  }
  console.log('─'.repeat(65));
  console.log(`  Total connected pairs: ${edges.size}\n`);
}

// ─────────────────────────────────────────────
// MAIN
// ─────────────────────────────────────────────

async function main() {
  const instrDictPath = path.join(__dirname, '..', 'src', 'instr_dict.json');

  if (!fs.existsSync(instrDictPath)) {
    console.error(`  ✗ instr_dict.json not found at: ${instrDictPath}`);
    console.error('  Make sure you run this from inside risc-v-explorer/');
    process.exit(1);
  }

  console.log('\n  RISC-V Instruction Set Explorer');
  console.log('  LFX Mentorship Coding Challenge\n');

  // ── Tier 1 ──
  console.log('  Running Tier 1: Instruction Set Parsing...');
  const { extensionMap, multiExtensionInstrs, instrDict } =
    parseInstrDict(instrDictPath);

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
    console.error('  ✗ Tier 2 failed:', err.message);
    console.error('  Make sure git is installed and you have internet access.\n');
  }

  // ── Tier 3: Graph ──
  console.log('  Running Tier 3: Shared Instruction Graph...');
  const edges = buildSharedInstructionGraph(instrDict);
  printGraph(edges);
}

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});