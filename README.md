# Alaskan API

## Local Development

1. Copy environment variables:

   ```bash
   cp .env.example .env
   ```

2. Install dependencies:

   ```bash
   npm install
   ```

3. Start the server:
   ```bash
   npm start
   ```

## Docker Build (Local Testing)

```bash
docker build -t alaskan-api .
docker run -p 3000:3000 alaskan-api
```

## Easy Panel Deployment

See `EASYPANEL_DEPLOY.md` for detailed deployment instructions.

## API Documentation

See `API_DOC.md` for API usage examples.

## Robux Sender

`robuxRoutes.js` เชื่อม API นี้กับบริการ [robux-sender](https://github.com/moswj01/Rb/tree/claude/quirky-goodall-qob2uc/robux-sender) โทเคนของ robux-sender อยู่ฝั่งเซิร์ฟเวอร์เท่านั้น เบราว์เซอร์ไม่เห็น

| ตัวแปร | ความหมาย |
|---|---|
| `ROBUX_SENDER_URL` | ที่อยู่ของ robux-sender เช่น `http://robux-sender:3000` (ควรเป็นเครือข่ายภายใน) |
| `ROBUX_SENDER_TOKEN` | ค่าเดียวกับ `ADMIN_TOKEN` ของ robux-sender |
| `ROBUX_ALLOWED_ROLES` | (ไม่บังคับ) role ที่ใช้เมนูแอดมินได้ คั่นด้วยจุลภาค เว้นว่าง = ทุกบัญชีที่ล็อกอิน |
| `ROBUX_PUBLIC_ORDERS` | `true` เพื่อเปิดหน้าสั่งซื้อของลูกค้า (ค่าเริ่มต้นปิด) |
| `ROBUX_PUBLIC_MAX_AMOUNT` | จำนวน Robux สูงสุดต่อออเดอร์ของลูกค้า (ค่าเริ่มต้น 5000) |
| `ROBUX_PRICE_PER_ROBUX` | (ไม่บังคับ) ราคาบาทต่อ 1 Robux ใช้แสดงยอดที่ต้องชำระ |

- `/api/robux/*` — แอดมิน ต้องมี JWT: `status`, `check`, `orders`, `orders/:id`, `orders/:id/(approve|cancel|retry|resolve)`
- `/api/robux/public/*` — ลูกค้า ไม่ต้องล็อกอิน: `config`, `check`, `orders`, `orders/:reference` ออเดอร์ที่ลูกค้าสร้างจะอยู่ในสถานะ "รออนุมัติ" เสมอ และจะถูกส่งเมื่อแอดมินกดอนุมัติเท่านั้น
