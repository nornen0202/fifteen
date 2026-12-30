;; 새 사진(float32 1,280개씩)과 저장한 사진(배율 float32 하나 + int8 1,280개씩)의 내적을 한 번에 구해, 하나라도 문턱 이상인 새 사진의 자리를 비트로 돌려준다.
;; marker는 사진(JPEG)의 압축된 그림에서 다음 표식을 찾는다.
;; JS로 하면 요청이 뜸한 서버에서 최적화되기 전의 느린 코드로 돌아 CPU를 많이 쓴다. 다시 만들기: npm의 wabt에 있는 wat2wasm similar.wat -o similar.wasm
(module
  (memory (export "memory") 5) ;; 327,680바이트: 사진 한 장(최대 300,000)이 들어간다
  (func $sum (param $s v128) (result f32)
    (f32.add (f32.add (f32x4.extract_lane 0 (local.get $s)) (f32x4.extract_lane 1 (local.get $s))) (f32.add (f32x4.extract_lane 2 (local.get $s)) (f32x4.extract_lane 3 (local.get $s)))))
  ;; i부터 end 앞까지에서, 뒤따르는 바이트가 00도 재시작 표식(d0~d7)도 아닌 ff의 자리. 없으면 -1. 한 번에 16자리씩 본다
  (func (export "marker") (param $i i32) (param $end i32) (result i32) (local $next v128) (local $hit i32)
    (block $none (loop $sixteen
      (br_if $none (i32.ge_u (local.get $i) (local.get $end)))
      (local.set $next (v128.load offset=1 (local.get $i)))
      (local.set $hit (i8x16.bitmask (v128.andnot (i8x16.eq (v128.load (local.get $i)) (i8x16.splat (i32.const 0xff)))
        (v128.or (i8x16.eq (local.get $next) (i8x16.splat (i32.const 0))) (i8x16.eq (v128.and (local.get $next) (i8x16.splat (i32.const 0xf8))) (i8x16.splat (i32.const 0xd0)))))))
      (if (local.get $hit) (then
        (local.set $i (i32.add (local.get $i) (i32.ctz (local.get $hit))))
        (return (select (local.get $i) (i32.const -1) (i32.lt_u (local.get $i) (local.get $end))))))
      (local.set $i (i32.add (local.get $i) (i32.const 16)))
      (br $sixteen)))
    (i32.const -1))
  ;; float32 1,280개의 제곱의 합
  (func (export "squares") (param $a i32) (result f32) (local $end i32) (local $v v128) (local $s v128)
    (local.set $end (i32.add (local.get $a) (i32.const 5120)))
    (loop $four
      (local.set $v (v128.load (local.get $a)))
      (local.set $s (f32x4.add (local.get $s) (f32x4.mul (local.get $v) (local.get $v))))
      (br_if $four (i32.lt_u (local.tee $a (i32.add (local.get $a) (i32.const 16))) (local.get $end))))
    (call $sum (local.get $s)))
  (func (export "near") (param $new i32) (param $n i32) (param $old i32) (param $m i32) (param $limit f32) (result i32)
    (local $hit i32) (local $i i32) (local $j i32) (local $a i32) (local $b i32) (local $end i32) (local $q v128) (local $s v128) (local $t v128)
    (block $done (loop $photos
      (br_if $done (i32.ge_u (local.get $i) (local.get $n)))
      (local.set $j (i32.const 0))
      (block $next (loop $rows
        (br_if $next (i32.ge_u (local.get $j) (local.get $m)))
        (local.set $a (i32.add (local.get $new) (i32.mul (local.get $i) (i32.const 5120))))
        (local.set $b (i32.add (i32.add (local.get $old) (i32.mul (local.get $j) (i32.const 1284))) (i32.const 4)))
        (local.set $end (i32.add (local.get $b) (i32.const 1280)))
        (local.set $s (v128.const f32x4 0 0 0 0)) (local.set $t (v128.const f32x4 0 0 0 0))
        (loop $eight
          (local.set $q (v128.load8x8_s (local.get $b)))
          (local.set $s (f32x4.add (local.get $s) (f32x4.mul (v128.load (local.get $a)) (f32x4.convert_i32x4_s (i32x4.extend_low_i16x8_s (local.get $q))))))
          (local.set $t (f32x4.add (local.get $t) (f32x4.mul (v128.load offset=16 (local.get $a)) (f32x4.convert_i32x4_s (i32x4.extend_high_i16x8_s (local.get $q))))))
          (local.set $a (i32.add (local.get $a) (i32.const 32)))
          (br_if $eight (i32.lt_u (local.tee $b (i32.add (local.get $b) (i32.const 8))) (local.get $end))))
        (if (f32.ge (f32.mul (f32.load (i32.sub (local.get $end) (i32.const 1284))) (call $sum (f32x4.add (local.get $s) (local.get $t)))) (local.get $limit))
          (then (local.set $hit (i32.or (local.get $hit) (i32.shl (i32.const 1) (local.get $i)))) (br $next)))
        (local.set $j (i32.add (local.get $j) (i32.const 1)))
        (br $rows)))
      (local.set $i (i32.add (local.get $i) (i32.const 1)))
      (br $photos)))
    (local.get $hit)))
