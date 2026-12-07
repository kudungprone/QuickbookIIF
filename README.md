# PDF Bill → QuickBooks IIF

Web app chạy local: import hóa đơn PDF, tự nhận diện thông tin và xuất file `.iif`
để nhập vào QuickBooks Desktop dưới dạng **Bill (khoản phải trả nhà cung cấp)**.

## Cách chạy

```bash
npm install      # chỉ cần lần đầu
npm start
```

Mở trình duyệt: **http://localhost:3000**

> Dữ liệu được xử lý ngay trên máy bạn (localhost), file PDF không gửi ra internet.

## Cách dùng

1. **Nạp Chart of Accounts** (1 lần): bấm *Nạp account list*, chọn file PDF Chart of Accounts.
   App chỉ lấy các account trong nhánh **Merchandise Clearing Fee** (kèm đường dẫn cha:con)
   và lưu vào `data/accounts.json`.
2. **Thiết lập phiên**: nhập **POR** (vd `POR23`) và tài khoản A/P. Mọi dòng sẽ mang
   class `POR:container`, vd `POR23:EMCU5388112`.
3. Kéo thả (hoặc chọn) một/nhiều file PDF bill.
4. App nhận diện **Vendor, Invoice #, Ngày, mô tả dòng, Amount, Container #**, và tự
   **map mô tả → account QuickBooks**:
   - *khớp* / *đã nhớ*: dùng luôn.
   - *gợi ý*: account gần đúng nhất (kiểm tra lại).
   - *cần chọn*: chưa có tương đương → chọn trong ô account (có autocomplete).
   Khi bạn chọn account cho một mô tả, app **nhớ** lựa chọn đó (`data/mappings.json`)
   nên lần sau tự map.
5. Sửa trực tiếp nếu cần, rồi bấm **Tải file IIF** → `bills.iif`.
6. Trong QuickBooks: **File → Utilities → Import → IIF Files** → chọn `bills.iif`.

## Ghi nhớ mapping account

Mô tả trên bill thường khác tên account trong QuickBooks. Bạn chỉ cần chọn đúng account
**một lần** cho mỗi mô tả; app lưu lại và tự áp dụng cho các bill sau. Sửa/xóa mapping bằng
cách chọn lại account khác, hoặc xóa file `data/mappings.json` để làm lại từ đầu.

## POR / Class

Ô **POR** đặt cho cả phiên import. Với mỗi bill, class = `<POR>:<Container #>` và được ghi
vào cột `CLASS` của từng dòng `SPL` trong file IIF. QuickBooks sẽ tạo class `POR23` với
class con là số container.

## Thông tin nhận diện (mẫu Royal Foods)

| Trường | Nguồn trên PDF |
|---|---|
| Vendor | "Please remit payment to:" / công ty đầu trang |
| Invoice # | nhãn `INVOICE` |
| Ngày | nhãn `DATE` |
| Account | cột `DESCRIPTION` của từng dòng |
| Amount | cột `AMOUNT` |
| Container # | `CONTAINER #` → ghi vào Memo |

## Cấu trúc file IIF (giao dịch BILL)

- Dòng `TRNS`: ghi vào **Accounts Payable** (số âm = khoản phải trả).
- Mỗi dòng `SPL`: ghi vào **account chi phí** tương ứng (số dương).
- Tổng `TRNS` + các `SPL` = 0 (cân đối kế toán).

Tên tài khoản A/P mặc định là `Accounts Payable`; có thể đổi trong ô cấu hình trên giao diện.
**Lưu ý:** tên account chi phí (vd `TRANSFER FEE`) và tên vendor nên trùng với
danh mục đang có trong QuickBooks; nếu chưa có, QuickBooks sẽ tự tạo mới khi import.

## Cấu trúc mã nguồn

- `parser.js` — trích xuất text từ PDF (pdfjs-dist) + parse theo mẫu + sinh IIF.
- `server.js` — Express: `/api/parse` (đọc PDF) và `/api/iif` (xuất file).
- `public/` — giao diện web (index.html, app.js, styles.css).

## Thêm mẫu bill khác

Logic nhận diện nằm trong hàm `parseBill()` ở `parser.js`. Nếu có nhà cung cấp
dùng layout khác, bổ sung/điều chỉnh các regex trong hàm này.
