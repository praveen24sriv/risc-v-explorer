# RISC-V Instruction Set Explorer

**LFX Mentorship Coding Challenge Submission**
**Author:** Praveen Raj Srivastav

---

## What This Does

A JavaScript CLI tool that parses the RISC-V extension and instruction data from the [RISC-V Extensions Landscape](https://github.com/rpsene/riscv-extensions-landscape) repository, cross-references it against the official RISC-V ISA manual, and visualizes relationships between extensions.

---

## Requirements

- Node.js v18+
- Git (for Tier 2 — ISA manual cloning)
- Internet access (first run only, for cloning the ISA manual)

---

## Setup

```bash
# Clone the parent repo (if not already done)
git clone https://github.com/rpsene/riscv-extensions-landscape.git
cd riscv-extensions-landscape/risc-v-explorer

# No npm install needed — zero external dependencies
```

---

## Run

```bash
# Run full explorer (Tier 1 + Tier 2 + Tier 3)
node explorer.js

# Run tests (Tier 3 bonus)
node explorer.test.js
```

---

## Sample Output

### Tier 1 — Extension Summary Table

```
═════════════════════════════════════════════════════════════════
  TIER 1: RISC-V Extension Summary Table
═════════════════════════════════════════════════════════════════
  Extension Tag                Count    Example Mnemonic
─────────────────────────────────────────────────────────────────
  rv_a                         11       AMOADD.D
  rv_c                         36       C.ADD
  rv_d                         32       FADD.D
  rv_f                         30       FADD.S
  rv_i                         59       ADD
  rv_m                         13       DIV
  rv_zba                       4        SH1ADD
  rv_zbb                       23       ANDN
  ...
─────────────────────────────────────────────────────────────────
  Total extensions: 52
  Total instructions: 1188
═════════════════════════════════════════════════════════════════
```

### Tier 2 — Cross-Reference Report

```
═════════════════════════════════════════════════════════════════
  TIER 2: Cross-Reference Report
═════════════════════════════════════════════════════════════════

  ✓ MATCHED (in both sources): 42
  rv_i                      ↔  I
  rv_m                      ↔  M
  rv_a                      ↔  A
  ...

  ✗ In instr_dict.json ONLY: 8
  rv_zcmop
  rv_zimop
  ...

  ✗ In ISA Manual ONLY: 12
  Svnapot
  Ssaia
  ...

─────────────────────────────────────────────────────────────────
  SUMMARY
─────────────────────────────────────────────────────────────────
  Matched:       42
  JSON only:     8
  Manual only:   12
═════════════════════════════════════════════════════════════════
```

### Tier 3 — Shared Instruction Graph

```
═════════════════════════════════════════════════════════════════
  TIER 3 BONUS: Extensions Sharing Instructions (Graph)
═════════════════════════════════════════════════════════════════
  Extension A            Extension B            Shared
─────────────────────────────────────────────────────────────────
  rv_zca                 rv_c                   36     ████████████████████
  rv_zcf                 rv_c                   8      ████████
  rv_zcd                 rv_c                   4      ████
  ...
─────────────────────────────────────────────────────────────────
  Total connected pairs: 14
```

---

## Design Decisions

**1. Zero external dependencies**
Everything uses Node.js built-ins (`fs`, `path`, `child_process`). No npm install needed — keeps setup friction at zero and aligns with the repo's philosophy of simplicity.

**2. Normalization strategy for Tier 2**
The ISA manual uses names like `Zba`, `I`, `M` while `instr_dict.json` uses `rv_zba`, `rv_i`, `rv_m`. The normalizer strips the `rv_` prefix, removes underscores, and capitalizes the first letter before comparison. This handles the majority of naming differences while being transparent about what couldn't be matched.

**3. Shallow git clone for ISA manual**
`git clone --depth=1` fetches only the latest commit of the ISA manual — avoids downloading the full history (~150MB) and makes Tier 2 fast on first run.

**4. Exported functions for testability**
All core logic is exported so `explorer.test.js` can import and test individual functions without running the full CLI. This also makes the code reusable.

**5. Edge case handling**
- Instructions with no extension tags are handled gracefully (skipped)
- Empty `instr_dict.json` doesn't crash
- Missing ISA manual directory triggers a clear error message
- ISA manual already cloned → pulls latest instead of re-cloning

---

## File Structure

```
risc-v-explorer/
├── explorer.js          # Main CLI (Tier 1 + 2 + 3)
├── explorer.test.js     # Unit tests (Tier 3 bonus)
├── package.json
└── README.md
```

---

## Test Coverage

The test suite covers:

- Parsing and grouping instructions by extension
- Detecting multi-extension instructions
- Cross-reference matching with normalization
- Edge cases: empty dict, empty manual, instructions with no extensions
- Graph construction for shared instruction detection
