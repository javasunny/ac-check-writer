/**
 * Validates a 9-digit US ABA routing transit number using the 3-7-1 checksum:
 * (3*(d0+d3+d6) + 7*(d1+d4+d7) + (d2+d5+d8)) % 10 === 0
 */
export function isValidAbaRouting(routing: string): boolean {
  if (!/^\d{9}$/.test(routing)) {
    return false;
  }

  const d = Array.from(routing, (ch) => ch.charCodeAt(0) - 48);
  const sum =
    3 * (d[0] + d[3] + d[6]) +
    7 * (d[1] + d[4] + d[7]) +
    (d[2] + d[5] + d[8]);

  return sum % 10 === 0;
}
