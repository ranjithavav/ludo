/** A fair roll from 1 to 6. */
export function rollDie(): number {
  const b = new Uint8Array(1);
  do crypto.getRandomValues(b); while (b[0] >= 252); // 252 = 6 * 42, so every face is equally likely
  return (b[0] % 6) + 1;
}
