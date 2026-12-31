export function maskAccountNumber(accountNumber: string): string {
  const trimmed = accountNumber.trim();
  if (!trimmed) return "";
  if (trimmed.length <= 4) return "•".repeat(trimmed.length);
  return `••••${trimmed.slice(-4)}`;
}

export function maskSsn(ssn: string): string {
  const digits = ssn.replace(/\D/g, "");
  if (!digits) return "";
  if (digits.length < 4) return `***-**-${"*".repeat(digits.length)}`;
  return `***-**-${digits.slice(-4)}`;
}
