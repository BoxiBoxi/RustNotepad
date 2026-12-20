// Điểm nối để phím tắt trong editor gọi được logic của app mà không import vòng.
export const hooks = {
  /** Chạy một công cụ text (Rust) trên vùng chọn. */
  runTool: (_tool: string) => {},
  /** Chạy một lệnh của app theo id (vd "calc"). */
  runCommand: (_id: string) => {},
};
