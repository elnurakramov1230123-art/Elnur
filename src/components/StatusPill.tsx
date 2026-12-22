const LABEL: Record<string, [string, string]> = {
  draft: ["Черновик", ""], awaiting_payment: ["Ожидает оплаты", ""], paid: ["Оплачен, в очереди", "ok"], generating: ["Создаём фото", "ok"],
  qa_failed: ["Перегенерируем", "err"], delivered: ["Готов", "ok"], cancelled: ["Отменён", ""], refunded: ["Возврат", "err"],
};
export default function StatusPill({ status }: { status: string }) {
  const [t, c] = LABEL[status] ?? [status, ""];
  return <span className={`pill ${c}`}>{t}</span>;
}
