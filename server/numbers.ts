// Arithmetic the server and the window both do.

/** `n`, kept between `min` and `max`. */
export const clamp = (n: number, min: number, max: number): number => Math.min(max, Math.max(min, n))
