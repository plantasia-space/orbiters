/**
 * `pow` for the compiled DSP, without leaving wasm for the powers FAUST writes by itself.
 *
 * FAUST folds `x * x` into `pow(x, 2)` (and `x * x * x * x` into `pow(x, 4)`), and its wasm backend
 * imports `pow` from JavaScript: every square in a `.dsp` is a call out of the wasm per sample. This
 * small wasm module is bound in place of that import (`scripts/faust-build.mjs`, `withWorkletLayer`):
 * a whole exponent of 2, 3 or 4 is multiplied out, anything else goes on to `Math.pow`.
 *
 * The same numbers as before: a float's square is exact in a double, so `x * x` rounded to a float
 * is what `Math.pow(x, 2)` rounded to a float is; the cube and the fourth power are multiplied in
 * doubles (one rounding) and rounded to a float once, as `Math.pow`'s result is (a test compares
 * them over the floats' range; a NaN stays a NaN, its sign and payload are the engine's).
 *
 *   (module
 *     (import "m" "pow" (func $pow (param f32 f32) (result f32)))
 *     (func (export "powf") (param $x f32) (param $y f32) (result f32) (local $d f64)
 *       (if (result f32) (f32.eq (local.get $y) (f32.const 2))
 *         (then (f32.mul (local.get $x) (local.get $x)))
 *         (else (if (result f32) (f32.eq (local.get $y) (f32.const 4))
 *           (then (f64.mul (local.tee $d (f64.promote_f32 (local.get $x))) (local.get $d))
 *                 (f32.demote_f64 (f64.mul (local.tee $d) (local.get $d))))
 *           (else (if (result f32) (f32.eq (local.get $y) (f32.const 3))
 *             (then (f32.demote_f64 (f64.mul
 *                     (f64.mul (local.tee $d (f64.promote_f32 (local.get $x))) (local.get $d))
 *                     (f64.promote_f32 (local.get $x)))))
 *             (else (call $pow (local.get $x) (local.get $y))))))))))
 */
const POW_WASM = new Uint8Array([
  0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
  // type: (f32, f32) -> f32
  0x01, 0x07, 0x01, 0x60, 0x02, 0x7d, 0x7d, 0x01, 0x7d,
  // import "m" "pow"
  0x02, 0x09, 0x01, 0x01, 0x6d, 0x03, 0x70, 0x6f, 0x77, 0x00, 0x00,
  // one function, exported as "powf"
  0x03, 0x02, 0x01, 0x00,
  0x07, 0x08, 0x01, 0x04, 0x70, 0x6f, 0x77, 0x66, 0x00, 0x01,
  // code: one body, one f64 local
  0x0a, 0x50, 0x01, 0x4e, 0x01, 0x01, 0x7c,
  // y == 2: x * x
  0x20, 0x01, 0x43, 0x00, 0x00, 0x00, 0x40, 0x5b, 0x04, 0x7d,
  0x20, 0x00, 0x20, 0x00, 0x94,
  0x05,
  // y == 4: (x * x) * (x * x), in doubles
  0x20, 0x01, 0x43, 0x00, 0x00, 0x80, 0x40, 0x5b, 0x04, 0x7d,
  0x20, 0x00, 0xbb, 0x22, 0x02, 0x20, 0x02, 0xa2, 0x22, 0x02, 0x20, 0x02, 0xa2, 0xb6,
  0x05,
  // y == 3: (x * x) * x, in doubles
  0x20, 0x01, 0x43, 0x00, 0x00, 0x40, 0x40, 0x5b, 0x04, 0x7d,
  0x20, 0x00, 0xbb, 0x22, 0x02, 0x20, 0x02, 0xa2, 0x20, 0x00, 0xbb, 0xa2, 0xb6,
  0x05,
  // anything else: Math.pow
  0x20, 0x00, 0x20, 0x01, 0x10, 0x00,
  0x0b, 0x0b, 0x0b, 0x0b,
]);

/** The wasm export itself (not a JavaScript wrapper): a compiled DSP that imports it calls wasm to wasm. */
export const powf = new WebAssembly.Instance(new WebAssembly.Module(POW_WASM), { m: { pow: Math.pow } })
  .exports.powf as (x: number, y: number) => number;
