package expo.modules.skysightml

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.net.Uri
import androidx.exifinterface.media.ExifInterface
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min

/** An RGB photo as packed ARGB ints (what Bitmap.getPixels gives), already EXIF-rotated. */
class Rgb(val width: Int, val height: Int, val px: IntArray)

/**
 * Preprocessing that reproduces the Python reference exactly (ml/onnx_bench.py, ml/quant_eval.py):
 *  - detector: float bilinear resize, align_corners=False, no antialiasing (torch.nn.functional.interpolate);
 *  - backbone: Pillow's antialiased bicubic resize (fixed-point, two passes, uint8 between passes).
 * Mismatches here show up directly in the on-device parity self-test.
 */
object Preprocess {
  /** Largest side we decode at; bigger photos are subsampled by a power of two to bound memory. */
  private const val MAX_DECODE_SIDE = 4096

  fun load(context: Context, uriString: String): Rgb {
    val uri = if (uriString.contains("://")) Uri.parse(uriString) else Uri.parse("file://$uriString")
    val resolver = context.contentResolver
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    resolver.openInputStream(uri)!!.use { BitmapFactory.decodeStream(it, null, bounds) }
    var sample = 1
    while (max(bounds.outWidth, bounds.outHeight) / sample > MAX_DECODE_SIDE) sample *= 2
    val opts = BitmapFactory.Options().apply { inPreferredConfig = Bitmap.Config.ARGB_8888; inSampleSize = sample }
    var bmp = resolver.openInputStream(uri)!!.use { BitmapFactory.decodeStream(it, null, opts) }
      ?: throw IllegalArgumentException("Could not decode image: $uriString")
    val orientation = resolver.openInputStream(uri)!!.use {
      ExifInterface(it).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)
    }
    val m = Matrix()
    when (orientation) {
      ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> m.setScale(-1f, 1f)
      ExifInterface.ORIENTATION_ROTATE_180 -> m.setRotate(180f)
      ExifInterface.ORIENTATION_FLIP_VERTICAL -> m.setScale(1f, -1f)
      ExifInterface.ORIENTATION_TRANSPOSE -> { m.setRotate(90f); m.postScale(-1f, 1f) }
      ExifInterface.ORIENTATION_ROTATE_90 -> m.setRotate(90f)
      ExifInterface.ORIENTATION_TRANSVERSE -> { m.setRotate(-90f); m.postScale(-1f, 1f) }
      ExifInterface.ORIENTATION_ROTATE_270 -> m.setRotate(-90f)
    }
    if (!m.isIdentity) {
      val r = Bitmap.createBitmap(bmp, 0, 0, bmp.width, bmp.height, m, false)
      if (r !== bmp) bmp.recycle()
      bmp = r
    }
    val px = IntArray(bmp.width * bmp.height)
    bmp.getPixels(px, 0, bmp.width, 0, 0, bmp.width, bmp.height)
    val out = Rgb(bmp.width, bmp.height, px)
    bmp.recycle()
    return out
  }

  /** 1×3×size×size CHW floats, bilinear like torch (align_corners=False, antialias=False), then (x/255 − mean)/std. */
  fun detectorInput(img: Rgb, size: Int, mean: FloatArray, std: FloatArray): FloatArray {
    val out = FloatArray(3 * size * size)
    val sy = img.height.toDouble() / size
    val sx = img.width.toDouble() / size
    val x0 = IntArray(size); val x1 = IntArray(size); val lx = FloatArray(size)
    for (x in 0 until size) {
      val s = max(0.0, (x + 0.5) * sx - 0.5)
      val i = min(floor(s).toInt(), img.width - 1)
      x0[x] = i; x1[x] = min(i + 1, img.width - 1); lx[x] = (s - i).toFloat()
    }
    val plane = size * size
    for (y in 0 until size) {
      val s = max(0.0, (y + 0.5) * sy - 0.5)
      val y0 = min(floor(s).toInt(), img.height - 1)
      val y1 = min(y0 + 1, img.height - 1)
      val ly = (s - y0).toFloat()
      val r0 = y0 * img.width; val r1 = y1 * img.width
      for (x in 0 until size) {
        val a = img.px[r0 + x0[x]]; val b = img.px[r0 + x1[x]]; val c = img.px[r1 + x0[x]]; val d = img.px[r1 + x1[x]]
        val wx = lx[x]
        for (ch in 0 until 3) {
          val shift = 16 - 8 * ch
          val pa = ((a shr shift) and 255) / 255f; val pb = ((b shr shift) and 255) / 255f
          val pc = ((c shr shift) and 255) / 255f; val pd = ((d shr shift) and 255) / 255f
          val top = pa + (pb - pa) * wx
          val bot = pc + (pd - pc) * wx
          val v = top + (bot - top) * ly
          out[ch * plane + y * size + x] = (v - mean[ch]) / std[ch]
        }
      }
    }
    return out
  }

  /** The padded crop the Python code takes (stage2_train.crop): PIL crop with int-truncated coordinates. */
  fun crop(img: Rgb, box: FloatArray, pad: Float): Rgb {
    val w = img.width; val h = img.height
    val pw = (box[2] - box[0]) * pad; val ph = (box[3] - box[1]) * pad
    val c0 = max(0.0, ((box[0] - pw) * w).toDouble()); val c1 = max(0.0, ((box[1] - ph) * h).toDouble())
    val c2 = min(w.toDouble(), ((box[2] + pw) * w).toDouble()); val c3 = min(h.toDouble(), ((box[3] + ph) * h).toDouble())
    if (c2 - c0 < 8 || c3 - c1 < 8) return img
    val l = c0.toInt(); val t = c1.toInt(); val r = c2.toInt(); val b = c3.toInt()
    val cw = r - l; val chh = b - t
    val px = IntArray(cw * chh)
    for (y in 0 until chh) System.arraycopy(img.px, (t + y) * w + l, px, y * cw, cw)
    return Rgb(cw, chh, px)
  }

  /** 1×3×size×size CHW floats via Pillow's antialiased bicubic resize to size×size, then (x/255 − mean)/std. */
  fun backboneInput(img: Rgb, size: Int, mean: FloatArray, std: FloatArray): FloatArray {
    // Unpack to planar uint8.
    val n = img.width * img.height
    var planes = Array(3) { IntArray(n) }
    for (i in 0 until n) {
      val p = img.px[i]
      planes[0][i] = (p shr 16) and 255; planes[1][i] = (p shr 8) and 255; planes[2][i] = p and 255
    }
    var w = img.width; var h = img.height
    if (w != size) { planes = Array(3) { resampleH(planes[it], w, h, size) }; w = size }
    if (h != size) { planes = Array(3) { resampleV(planes[it], w, h, size) }; h = size }
    val out = FloatArray(3 * size * size)
    for (ch in 0 until 3) for (i in 0 until size * size) out[ch * size * size + i] = (planes[ch][i] / 255f - mean[ch]) / std[ch]
    return out
  }

  // ---- Pillow Resample.c, bicubic (a = −0.5), 8-bit fixed point ----
  private const val PRECISION_BITS = 32 - 8 - 2

  private fun bicubic(xIn: Double): Double {
    val a = -0.5; val x = if (xIn < 0) -xIn else xIn
    return when {
      x < 1.0 -> ((a + 2.0) * x - (a + 3.0)) * x * x + 1
      x < 2.0 -> (((x - 5) * x + 8) * x - 4) * a
      else -> 0.0
    }
  }

  private class Coeffs(val bounds: IntArray, val kk: IntArray, val ksize: Int)

  private fun coeffs(inSize: Int, outSize: Int): Coeffs {
    val scale = inSize.toDouble() / outSize
    val filterscale = max(scale, 1.0)
    val support = 2.0 * filterscale
    val ksize = ceil(support).toInt() * 2 + 1
    val bounds = IntArray(outSize * 2)
    val kk = IntArray(outSize * ksize)
    val k = DoubleArray(ksize)
    for (xx in 0 until outSize) {
      val center = (xx + 0.5) * scale
      val ss = 1.0 / filterscale
      var xmin = (center - support + 0.5).toInt(); if (xmin < 0) xmin = 0
      var xmax = (center + support + 0.5).toInt(); if (xmax > inSize) xmax = inSize
      xmax -= xmin
      var ww = 0.0
      for (x in 0 until xmax) { val v = bicubic((x + xmin - center + 0.5) * ss); k[x] = v; ww += v }
      for (x in 0 until xmax) {
        val v = if (ww != 0.0) k[x] / ww else k[x]
        kk[xx * ksize + x] = if (v < 0) (-0.5 + v * (1 shl PRECISION_BITS)).toInt() else (0.5 + v * (1 shl PRECISION_BITS)).toInt()
      }
      bounds[xx * 2] = xmin; bounds[xx * 2 + 1] = xmax
    }
    return Coeffs(bounds, kk, ksize)
  }

  private fun clip8(ss: Long): Int {
    val v = (ss shr PRECISION_BITS).toInt()
    return if (v < 0) 0 else if (v > 255) 255 else v
  }

  private fun resampleH(src: IntArray, w: Int, h: Int, outW: Int): IntArray {
    val c = coeffs(w, outW)
    val out = IntArray(outW * h)
    for (y in 0 until h) {
      val row = y * w
      for (xx in 0 until outW) {
        val xmin = c.bounds[xx * 2]; val xmax = c.bounds[xx * 2 + 1]; val base = xx * c.ksize
        var ss = 1L shl (PRECISION_BITS - 1)
        for (x in 0 until xmax) ss += src[row + x + xmin].toLong() * c.kk[base + x]
        out[y * outW + xx] = clip8(ss)
      }
    }
    return out
  }

  private fun resampleV(src: IntArray, w: Int, h: Int, outH: Int): IntArray {
    val c = coeffs(h, outH)
    val out = IntArray(w * outH)
    for (yy in 0 until outH) {
      val ymin = c.bounds[yy * 2]; val ymax = c.bounds[yy * 2 + 1]; val base = yy * c.ksize
      for (x in 0 until w) {
        var ss = 1L shl (PRECISION_BITS - 1)
        for (y in 0 until ymax) ss += src[(y + ymin) * w + x].toLong() * c.kk[base + y]
        out[yy * w + x] = clip8(ss)
      }
    }
    return out
  }
}
