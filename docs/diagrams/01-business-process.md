# 01 — Business process (As-Is / To-Be)

ProvenChain คือ MVP core สำหรับพิสูจน์ความถูกต้องของเอกสาร: CLI hash เอกสารแบบ SHA-256 บนเครื่อง และ smart contract `NotaryRegistry` เก็บเฉพาะ hash, ผู้ส่ง และเวลา block บน EVM chain โดยไม่เก็บเนื้อหาเอกสาร วันนี้ทำงานแบบ local / ทดสอบ offline เท่านั้น ยังไม่ deploy ขึ้น testnet

Last reviewed: 2026-12-07 · commit `e382fe1`

## As-Is (จากโค้ดวันนี้)

```mermaid
flowchart TD
  DOC["local document (founder-owned fixture)"] --> HASH["npm run hash: scripts/hash-document.mjs"]
  HASH --> DIG["JSON: SHA-256 digest 0x..., byte_length, source_path (absolute path), contents_persisted false"]
  DOC --> VER["npm run verify: scripts/verify-document.mjs"]
  DIG -->|"expected digest"| VER
  VER --> ARGS{"arguments valid?"}
  ARGS -->|no| USAGE["usage error: stderr, exit 2"]
  ARGS -->|yes| READ{"file readable, digest well-formed?"}
  READ -->|no| ERR["error: stderr only, no JSON, exit 1"]
  READ -->|yes| MATCH{"digest matches?"}
  MATCH -->|yes| OK["verified: JSON matches true (expected_hash, source_path), exit 0"]
  MATCH -->|no| BAD["mismatch: JSON matches false, exit 1; with --onchain the digest is not sent"]
  OK -.->|"opt-in --onchain: eth_call getRecord(digest) via RPC; test files only"| GET
  GET -.->|"--onchain: notarized false"| NOREC["JSON onchain.notarized false, exit 1"]
  GET -.->|"--onchain: RPC or contract error"| ERR
  SOL["contracts/NotaryRegistry.sol"] --> COMP["npm run compile: solc 0.8.30 (scripts/compile-contract.mjs)"]
  COMP --> EVM["tests: in-memory EVM (@ethereumjs/evm)"]
  EVM --> NOT["notarize(bytes32): reject zero / duplicate, store submitter + timestamp, emit event"]
  NOT --> GET["getRecord(bytes32): submitter, timestamp, notarized"]
  CI["ci.yml: shared ci-node + security, Slither"] --> EVM
  EVM --> REV["review gate: exact ABI, no external call / create / selfdestruct opcodes, runtime hash = docs/CONTRACT-REVIEW.md"]
  GATE["legal / privacy gate: blocked pending review"] -.->|"no testnet deploy"| NET["EVM testnet (not deployed)"]
```

Sources: `scripts/hash-document.mjs`, `scripts/verify-document.mjs`, `scripts/compile-contract.mjs`, `src/document-hash.mjs`, `src/onchain-record.mjs`, `contracts/NotaryRegistry.sol`, `tests/notary-registry-evm.test.mjs`, `tests/notary-registry-property.test.mjs`, `tests/contract-review.test.mjs`, `docs/CONTRACT-REVIEW.md`, `tests/onchain-verify.test.mjs`, `.github/workflows/ci.yml`, `README.md`, `docs/LEGAL-PRIVACY-GATE.md`

`verify` มีสามทางที่ exit ไม่เป็น 0 และต้องแยกกัน: exit 2 = ใช้คำสั่งผิด; exit 1 ไม่มี JSON (stderr) = อ่านไฟล์ไม่ได้, digest ผิดรูปแบบ หรือ RPC / contract ผิดพลาด จึงยังไม่รู้ว่าเอกสารตรงหรือไม่; exit 1 มี JSON = ตรวจได้จริงแต่ไม่ตรง (`matches: false`) หรือไม่มีบันทึกบน chain (`onchain.notarized: false`) (G12)

ข้อเท็จจริงจากโค้ด: ไม่มี script deploy, wallet, API, database หรือ frontend ใน repo; `verify` เทียบ digest บนเครื่องเป็นค่าเริ่มต้น และอ่าน `getRecord` จาก chain ผ่าน RPC ก็ต่อเมื่อสั่ง `--onchain` (ใช้กับไฟล์ทดสอบเท่านั้น, G4)

JSON ที่ `hash` และ `verify` พิมพ์ออกมามี `source_path` เป็นพาธเต็มของไฟล์ (อาจมีชื่อผู้ใช้และชื่อไฟล์): `contents_persisted: false` หมายถึงไม่เก็บเนื้อหา ไม่ได้หมายถึงไม่เปิดเผย metadata ก่อนแนบ JSON เป็นหลักฐานต้องตัดหรือปิด `source_path`

## To-Be (`PRODUCT.md` §Exit evidence for the next gate; `docs/ARCHITECTURE-DECISION.md`; `docs/LEGAL-PRIVACY-GATE.md`; `docs/DISCOVERY-PLAN.md`)

```mermaid
flowchart TD
  DISC["20 discovery interviews (10 SME + 10 freelancer / agency)"] --> EXIT{"every discovery exit criterion met?"}
  EXIT -->|"no: keep interviewing or record a failed hypothesis"| DISC
  EXIT -->|"yes: 20 interviews; findings by cohort without personal data; 12+ pain confirmations or failed hypothesis recorded; 10+ verification use cases; 3+ pilot candidates (approved private handling); no real document in repo or on chain"| DEC{"recommendation before testnet onboarding: proceed / narrow / pivot / stop"}
  DEC -->|"narrow / pivot / stop"| HALT["no testnet onboarding"]
  GATE["legal / privacy gate passed: written opinion, PIA, public-data policy, terms"] --> APPR["human-approved testnet network, deployer wallet, RPC, gas ceiling, explorer publication, retention of deployment artifacts; secrets via approved secret mechanism"]
  TECH["pre-testnet checks (G8 done): property tests, Slither, ABI + bytecode review in docs/CONTRACT-REVIEW.md; owner sign-off"] --> DEPLOY["deploy NotaryRegistry on EVM testnet"]
  APPR --> DEPLOY
  DEPLOY --> PUB["publish source on the explorer only as approved; keep deployment artifacts (compiler, settings, ABI, bytecode, deploy tx) as approved"]
  DOC["non-sensitive founder-owned fixture only"] --> HASH["npm run hash"]
  HASH --> DIG["SHA-256 digest"]
  PUB --> TX["one bounded, reviewed testnet transaction: notarize(bytes32)"]
  DIG --> TX
  TX --> GET["npm run verify -- --onchain: getRecord(bytes32)"]
  GET --> CHK{"notarized true, submitter = deployer wallet, timestamp = tx block?"}
  CHK -->|no| STOP["stop: investigate before any pilot"]
  CHK -->|yes| REC["record tx hash, chain ID, contract address, compiler version, getRecord result (no fixture contents)"]
  DEC -->|proceed| PILOT["3-5 manual pilot users verify sample hashes"]
  REC --> PILOT
```

Sources: `PRODUCT.md` §Exit evidence for the next gate, `docs/ARCHITECTURE-DECISION.md` §Decision, `docs/LEGAL-PRIVACY-GATE.md` §Pre-testnet acceptance gate, `docs/TEST-STRATEGY.md` §Required before testnet, `docs/DISCOVERY-PLAN.md` §Exit criteria, `docs/INTERVIEW-EVIDENCE-REGISTER.md` §Exit decision, `docs/SECURITY-AND-PRIVACY.md` §Testnet approval gate, `docs/CONTRACT-REVIEW.md`, `README.md` §Testnet boundary

ลำดับ: ตัดสินใจจาก discovery ได้เมื่อเกณฑ์ปิด discovery ครบทุกข้อ (รวมเกณฑ์ใน `docs/DISCOVERY-PLAN.md` และ `docs/INTERVIEW-EVIDENCE-REGISTER.md`; ไม่ใช่แค่สัมภาษณ์ครบ 20 และมีผู้สมัคร pilot 3 คน) ก่อนรับผู้ใช้เข้า testnet; pilot เริ่มได้เมื่อ recommendation = proceed และอ่าน `getRecord` ของธุรกรรมทดสอบได้ `notarized: true` ตรงผู้ส่งและเวลา แล้วบันทึกผลนั้นไว้; ธุรกรรม testnet ส่งได้หลัง gate ผ่าน, owner อนุมัติ network / wallet / RPC / gas, ตรวจสัญญาทางเทคนิคครบ และ deploy แล้วเท่านั้น โดยใช้ไฟล์ทดสอบที่ไม่อ่อนไหวและเป็นของ founder และ inject wallet / RPC ผ่านกลไก secret ที่อนุมัติ (ห้ามใส่ private key ใน repo หรือ command line)

## Gap

| ID | As-Is → To-Be | Status | Owner | Evidence |
|---|---|---|---|---|
| G1 | ไม่มีความเห็นจากผู้เชี่ยวชาญด้านกฎหมาย / privacy → written preliminary opinion, PIA/DPIA, นโยบายข้อมูลสาธารณะ, terms | blocked | owner | `docs/LEGAL-PRIVACY-GATE.md` §Pre-testnet acceptance gate (Decision: blocked pending review) |
| G2 | ยังไม่เลือก network, wallet, RPC และงบ gas → owner อนุมัติ testnet network และ gas ceiling | blocked | owner | `docs/ARCHITECTURE-DECISION.md` §Explicit non-decisions; gate row Network budget |
| G3 | ไม่มี deploy และ testnet transaction → contract บน testnet + reviewed transaction (deploy ไม่อัตโนมัติจนกว่า gate ผ่าน) | blocked | claude | `README.md` §Testnet boundary; `PRODUCT.md` §Exit evidence |
| G4 | `verify` เทียบ digest บนเครื่องเท่านั้น → เพิ่ม flag `--onchain` (opt-in) ที่ตรวจกับ `getRecord` บน chain; ค่าเริ่มต้นยังตรวจบนเครื่อง; `--onchain` ส่ง digest ไปให้ผู้ให้บริการ RPC จึงใช้กับไฟล์ทดสอบเท่านั้นจนกว่า owner อนุมัติ RPC สำหรับไฟล์ลูกค้า (owner ตัดสิน 2026-11-28: เพิ่ม) | done | claude | `scripts/verify-document.mjs`; `src/onchain-record.mjs`; `tests/onchain-verify.test.mjs`; `README.md` §Optional on-chain check (2026-12-06) |
| G5 | discovery interview 0 จาก 20 → 10 SME + 10 freelancer / agency พร้อมผลสรุปแบบ aggregate | todo | owner | `docs/INTERVIEW-EVIDENCE-REGISTER.md` (Interviews completed 0); `docs/DISCOVERY-PLAN.md` |
| G6 | ไม่มี pilot candidate / pilot user → อย่างน้อย 3 pilot candidates ก่อนตัดสินใจ, แล้ว 3–5 manual pilot users ตรวจ sample hash บน testnet หลัง recommendation = proceed | todo | owner | `docs/DISCOVERY-PLAN.md` §Exit criteria; `PRODUCT.md` §Exit evidence |
| G7 | การตัดสินใจ proceed / narrow / pivot / stop ยังรอหลักฐาน → owner บันทึก recommendation ก่อนรับผู้ใช้เข้า testnet; owner ตัดสิน 2026-11-28: ยังไม่ตัดสินจนกว่าจะมีหลักฐานจากผู้ใช้; ทบทวน 2026-12-31 | decide | owner | `docs/DISCOVERY-PLAN.md` (Decision: pending evidence) |
| G8 | มีแค่ EVM behaviour tests → fuzz / property tests สำหรับ `bytes32` ที่ไม่เป็นศูนย์, Solidity static analyzer, ทบทวน bytecode / ABI เทียบ source ก่อน deploy → ทำแล้ว 2026-12-07: property tests (34 ค่าขอบ + 200 ค่าจาก seed), Slither ใน CI (แก้ pragma เป็น `0.8.30`, timestamp เป็น existence flag จึงยอมรับพร้อมเหตุผล), review gate ตรวจ ABI / opcode / hash ของ runtime code เทียบ `docs/CONTRACT-REVIEW.md` | done | claude | `docs/CONTRACT-REVIEW.md`; `tests/notary-registry-property.test.mjs`; `tests/contract-review.test.mjs`; `.github/workflows/ci.yml` job `slither` |
| G9 | To-Be ให้ deploy หลังอนุมัติ network, wallet, RPC, gas แต่ยังขาดการอนุมัติการเผยแพร่ผ่าน explorer และการเก็บ artifacts → เพิ่มขั้นนี้ (Codex review 2026-11-28, จดไว้แทนการวาดใหม่ตามที่ owner สั่ง) → วาดแล้ว 2026-12-07: APPR รวม explorer publication + retention ของ artifacts และมีขั้น PUB หลัง deploy ก่อนธุรกรรม | done | claude | To-Be ข้างบน; `docs/SECURITY-AND-PRIVACY.md` §Testnet approval gate |
| G10 | ทาง `proceed` เปิดเมื่อสัมภาษณ์ครบ 20 คนและมีผู้สมัคร pilot 3 คน โดยไม่ตรวจเกณฑ์ปิด discovery ข้ออื่น → เพิ่มการตรวจเกณฑ์ครบ (Codex review 2026-11-28, จดไว้แทนการวาดใหม่ตามที่ owner สั่ง) → วาดแล้ว 2026-12-07: ขั้น EXIT ตรวจเกณฑ์ปิดทุกข้อก่อน DEC | done | claude | To-Be ข้างบน; `docs/INTERVIEW-EVIDENCE-REGISTER.md` §Exit decision; `docs/DISCOVERY-PLAN.md` §Exit criteria |
| G11 | บันทึกหลักฐานจบก่อนเรียก `getRecord` และไปถึง pilot ได้แม้ได้ `notarized: false` → บันทึกผลตรวจบน testnet และต้องผ่านก่อน pilot (Codex review 2026-11-28, จดไว้แทนการวาดใหม่ตามที่ owner สั่ง) → วาดแล้ว 2026-12-07: TX → `verify --onchain` → ตรวจ notarized / ผู้ส่ง / เวลา → บันทึกผล → pilot; ไม่ผ่าน = หยุด; `docs/TEST-STRATEGY.md` ระบุเหมือนกัน | done | claude | To-Be ข้างบน; `docs/TEST-STRATEGY.md` §Required before testnet |
| G12 | As-Is แสดง `mismatch (exit 1)` เป็นทางล้มเหลวเดียว แต่ไฟล์อ่านไม่ได้หรือ digest ผิดรูปแบบก็ได้ exit 1 (stderr, ไม่มี JSON) ส่วน mismatch จริงส่ง JSON `matches: false` → แยกสองทาง (Codex review 2026-11-28, จดไว้แทนการวาดใหม่ตามที่ owner สั่ง) → วาดแล้ว 2026-12-07: As-Is แยก usage (exit 2), error ไม่มี JSON (exit 1), mismatch / ไม่มีบันทึกบน chain มี JSON (exit 1) | done | claude | As-Is ข้างบน; `scripts/verify-document.mjs` |

## Open questions

- gate control "Secret boundary" (wallet / RPC ผ่านกลไก secret ที่อนุมัติ) จะใช้ Infisical หรือไม่ ยังไม่มีเอกสารระบุ
