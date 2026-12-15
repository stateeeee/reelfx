// Matrici affini 2D nel formato Canvas [a, b, c, d, e, f]: x' = a x + c y + e ; y' = b x + d y + f
export const I = () => [1, 0, 0, 1, 0, 0];

// mul(A, B) = A ∘ B (prima B, poi A)
export function mul(A, B) {
  return [
    A[0] * B[0] + A[2] * B[1],
    A[1] * B[0] + A[3] * B[1],
    A[0] * B[2] + A[2] * B[3],
    A[1] * B[2] + A[3] * B[3],
    A[0] * B[4] + A[2] * B[5] + A[4],
    A[1] * B[4] + A[3] * B[5] + A[5],
  ];
}
export const T = (x, y) => [1, 0, 0, 1, x, y];
export const S = (x, y = x) => [x, 0, 0, y, 0, 0];
export function R(deg) {
  const r = (deg * Math.PI) / 180;
  const c = Math.cos(r), s = Math.sin(r);
  return [c, s, -s, c, 0, 0]; // positivo = orario (asse y verso il basso, come AE)
}
export function apply(M, x, y) {
  return [M[0] * x + M[2] * y + M[4], M[1] * x + M[3] * y + M[5]];
}
export function invert(M) {
  const det = M[0] * M[3] - M[1] * M[2];
  if (Math.abs(det) < 1e-12) return null;
  const a = M[3] / det, b = -M[1] / det, c = -M[2] / det, d = M[0] / det;
  return [a, b, c, d, -(a * M[4] + c * M[5]), -(b * M[4] + d * M[5])];
}
export function chain(...ms) {
  let r = I();
  for (const m of ms) r = mul(r, m);
  return r;
}
export function maxScale(M) {
  return Math.max(Math.hypot(M[0], M[1]), Math.hypot(M[2], M[3]));
}
