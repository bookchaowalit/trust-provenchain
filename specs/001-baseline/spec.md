# SPEC-001 พิสูจน์ว่าเอกสารมีอยู่ ณ เวลาหนึ่ง

เกณฑ์รับงานของสิ่งที่ใช้อยู่จริง เขียนย้อนหลัง 2026-12-31 จาก `PRODUCT.md` และการทดสอบที่มี ไม่ได้เพิ่มความต้องการใหม่

ใช้ในเครื่องและเครือข่ายทดสอบ ไม่อ้างผลทางกฎหมาย

## เกณฑ์รับงาน (acceptance criteria)

| ข้อ | ต้องเป็นจริง | พิสูจน์ด้วย |
|---|---|---|
| AC-01 | เอกสารที่เปลี่ยนแม้นิดเดียวถูกจับได้ | `tests/document-hash.test.mjs`: "verification detects changed document bytes" |
| AC-02 | ลงทะเบียนครั้งแรกเก็บผู้ส่งและเวลาของบล็อก | `tests/notary-registry-evm.test.mjs`: "first registration stores submitter and block timestamp and emits DocumentNotarized" |
| AC-03 | ลายนิ้วมือที่ต่างกันบิตเดียวไม่ถือว่าลงทะเบียนแล้ว | `tests/notary-registry-property.test.mjs`: "a hash one bit away from a notarized hash is not notarized" |
| AC-04 | ตรวจตามปกติไม่ต่อเน็ต | `tests/onchain-verify.test.mjs`: "the default verify never contacts an RPC endpoint" |
| AC-05 | สัญญามีแค่อ่านและเขียนการลงทะเบียน | `tests/contract-compile.test.mjs`: "NotaryRegistry compiles and exposes only the notarization read/write surface" |
| AC-06 | ข้อผิดพลาดไม่เผยข้อความของผู้ให้บริการ | `tests/onchain-verify.test.mjs`: "fetchOnchainRecord reports a JSON-RPC error by code without the provider text" |

## นอกขอบเขต

การใช้บนเครือข่ายจริง และการรับรองผลทางกฎหมาย
