/**
 * Unit Tests for RISC-V Instruction Set Explorer
 * Tier 3 - Bonus
 */

import { strict as assert } from 'assert';
import {
  parseInstrDict,
  crossReference,
  buildSharedInstructionGraph,
  printSummaryTable,
  printMultiExtensionInstrs,
} from './explorer.js';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
    passed++;
  } catch (err) {
    console.log(`  ✗ ${name}`);
    console.log(`    → ${err.message}`);
    failed++;
  }
}

// ─────────────────────────────────────────────
// MOCK DATA
// ─────────────────────────────────────────────

const mockInstrDict = {
  add: {
    encoding: '0000000----------000-----0110011',
    variable_fields: ['rd', 'rs1', 'rs2'],
    extension: ['rv_i'],
    match: '0x33',
    mask: '0xfe00707f',
  },
  mul: {
    encoding: '0000001----------000-----0110011',
    variable_fields: ['rd', 'rs1', 'rs2'],
    extension: ['rv_m'],
    match: '0x2000033',
    mask: '0xfe00707f',
  },
  sh1add: {
    encoding: '0010000----------010-----0110011',
    variable_fields: ['rd', 'rs1', 'rs2'],
    extension: ['rv_zba'],
    match: '0x20002033',
    mask: '0xfe00707f',
  },
  // Multi-extension instruction
  shared_instr: {
    encoding: '0000010----------000-----0110011',
    variable_fields: ['rd', 'rs1', 'rs2'],
    extension: ['rv_i', 'rv_m'],
    match: '0x4000033',
    mask: '0xfe00707f',
  },
};

// ─────────────────────────────────────────────
// WRITE MOCK FILE FOR TESTING
// ─────────────────────────────────────────────

import fs from 'fs';
const mockPath = path.join(__dirname, 'mock_instr_dict.json');
fs.writeFileSync(mockPath, JSON.stringify(mockInstrDict, null, 2));

function tryUnlink(filePath) {
  try {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {
    // ignore cleanup errors
  }
}

function cleanupMockFiles() {
  tryUnlink(mockPath);
}

process.on('exit', cleanupMockFiles);
process.on('SIGINT', () => {
  cleanupMockFiles();
  process.exit(1);
});

// ─────────────────────────────────────────────
// TIER 1 TESTS
// ─────────────────────────────────────────────

console.log('\n  Running Unit Tests...\n');
console.log('  ── Tier 1: Parsing Tests ─────────────────────────────');

test('parseInstrDict returns extensionMap', () => {
  const { extensionMap } = parseInstrDict(mockPath);
  assert.ok(extensionMap instanceof Map, 'extensionMap should be a Map');
  assert.ok(extensionMap.size > 0, 'extensionMap should not be empty');
});

test('extensionMap groups instructions correctly', () => {
  const { extensionMap } = parseInstrDict(mockPath);
  assert.ok(extensionMap.has('rv_i'), 'rv_i should exist');
  assert.ok(extensionMap.has('rv_m'), 'rv_m should exist');
  assert.ok(extensionMap.has('rv_zba'), 'rv_zba should exist');
});

test('rv_i has correct instruction count', () => {
  const { extensionMap } = parseInstrDict(mockPath);
  // add + shared_instr both belong to rv_i
  assert.equal(extensionMap.get('rv_i').length, 2, 'rv_i should have 2 instructions');
});

test('multi-extension instructions detected', () => {
  const { multiExtensionInstrs } = parseInstrDict(mockPath);
  assert.ok(
    multiExtensionInstrs.length > 0,
    'Should find instructions with multiple extensions'
  );
  const found = multiExtensionInstrs.find((i) => i.mnemonic === 'shared_instr');
  assert.ok(found, 'shared_instr should be in multiExtensionInstrs');
});

test('multi-extension instruction has correct extensions listed', () => {
  const { multiExtensionInstrs } = parseInstrDict(mockPath);
  const found = multiExtensionInstrs.find((i) => i.mnemonic === 'shared_instr');
  assert.ok(found.extensions.includes('rv_i'), 'Should include rv_i');
  assert.ok(found.extensions.includes('rv_m'), 'Should include rv_m');
});

test('instrDict is returned correctly', () => {
  const { instrDict } = parseInstrDict(mockPath);
  assert.ok(instrDict.add, 'add should exist in instrDict');
  assert.equal(instrDict.add.match, '0x33', 'add match should be 0x33');
});

// ─────────────────────────────────────────────
// TIER 2 TESTS
// ─────────────────────────────────────────────

console.log('\n  ── Tier 2: Cross-Reference Tests ────────────────────');

test('crossReference finds matches correctly', () => {
  const { extensionMap } = parseInstrDict(mockPath);
  const manualExtensions = new Set(['I', 'M', 'Zba', 'F', 'D']);
  const { matched } = crossReference(extensionMap, manualExtensions);
  assert.ok(matched.length > 0, 'Should find matches');
});

test('crossReference identifies json-only extensions', () => {
  const { extensionMap } = parseInstrDict(mockPath);
  // Manual doesn't have rv_zba equivalent
  const manualExtensions = new Set(['I', 'M']); // No Zba
  const { jsonOnly } = crossReference(extensionMap, manualExtensions);
  assert.ok(jsonOnly.length > 0, 'Should find json-only extensions');
  assert.ok(jsonOnly.includes('rv_zba'), 'rv_zba should be json-only');
});

test('crossReference identifies manual-only extensions', () => {
  const { extensionMap } = parseInstrDict(mockPath);
  const manualExtensions = new Set(['I', 'M', 'F', 'D', 'V']); // V not in mock
  const { manualOnly } = crossReference(extensionMap, manualExtensions);
  assert.ok(manualOnly.length > 0, 'Should find manual-only extensions');
});

test('normalization handles rv_ prefix correctly', () => {
  const { extensionMap } = parseInstrDict(mockPath);
  // rv_i should match manual's "I"
  const manualExtensions = new Set(['I']);
  const { matched } = crossReference(extensionMap, manualExtensions);
  const hasIMatch = matched.some((m) => m.json === 'rv_i');
  assert.ok(hasIMatch, 'rv_i should match I from manual');
});

// ─────────────────────────────────────────────
// TIER 3 TESTS
// ─────────────────────────────────────────────

console.log('\n  ── Tier 3: Graph Tests ───────────────────────────────');

test('buildSharedInstructionGraph returns a Map', () => {
  const edges = buildSharedInstructionGraph(mockInstrDict);
  assert.ok(edges instanceof Map, 'edges should be a Map');
});

test('graph detects shared instructions between extensions', () => {
  const edges = buildSharedInstructionGraph(mockInstrDict);
  assert.ok(edges.size > 0, 'Should find at least one shared edge');
});

test('graph edge key is sorted and consistent', () => {
  const edges = buildSharedInstructionGraph(mockInstrDict);
  // rv_i and rv_m share shared_instr
  const key1 = 'rv_i---rv_m';
  const key2 = 'rv_m---rv_i';
  const hasEdge = edges.has(key1) || edges.has(key2);
  assert.ok(hasEdge, 'Edge between rv_i and rv_m should exist');
});

test('graph correctly counts shared instruction count', () => {
  const edges = buildSharedInstructionGraph(mockInstrDict);
  const key = 'rv_i---rv_m';
  assert.equal(edges.get(key), 1, 'Should have 1 shared instruction');
});

test('single-extension instructions do not create edges', () => {
  const singleExtDict = {
    add: { extension: ['rv_i'], encoding: '---', variable_fields: [], match: '0x0', mask: '0x0' },
    mul: { extension: ['rv_m'], encoding: '---', variable_fields: [], match: '0x0', mask: '0x0' },
  };
  const edges = buildSharedInstructionGraph(singleExtDict);
  assert.equal(edges.size, 0, 'No edges for single-extension instructions');
});

// ─────────────────────────────────────────────
// EDGE CASE TESTS
// ─────────────────────────────────────────────

console.log('\n  ── Edge Case Tests ───────────────────────────────────');

test('handles instructions with no extensions gracefully', () => {
  const edgeCaseDict = {
    weird: { encoding: '---', variable_fields: [], extension: [], match: '0x0', mask: '0x0' },
  };
  assert.doesNotThrow(() => buildSharedInstructionGraph(edgeCaseDict));
});

test('handles empty instr_dict gracefully', () => {
  const emptyPath = path.join(__dirname, 'empty_dict.json');
  fs.writeFileSync(emptyPath, JSON.stringify({}));
  const { extensionMap, multiExtensionInstrs } = parseInstrDict(emptyPath);
  assert.equal(extensionMap.size, 0, 'Empty dict = empty extensionMap');
  assert.equal(multiExtensionInstrs.length, 0, 'Empty dict = no multi-ext instrs');
  tryUnlink(emptyPath);
});

test('crossReference handles empty manual extensions', () => {
  const { extensionMap } = parseInstrDict(mockPath);
  const { matched, jsonOnly, manualOnly } = crossReference(extensionMap, new Set());
  assert.equal(matched.length, 0, 'No matches with empty manual');
  assert.ok(jsonOnly.length > 0, 'All json exts should be json-only');
  assert.equal(manualOnly.length, 0, 'No manual-only with empty manual');
});

// ─────────────────────────────────────────────
// RESULTS
// ─────────────────────────────────────────────

// Cleanup mock files
cleanupMockFiles();

console.log('\n' + '═'.repeat(65));
console.log(`  Test Results: ${passed} passed, ${failed} failed`);
console.log('═'.repeat(65) + '\n');

if (failed > 0) process.exit(1);