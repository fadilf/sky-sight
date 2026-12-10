package expo.modules.skysightml

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtSession
import android.content.Context
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.nio.FloatBuffer
import kotlin.math.exp
import kotlin.math.max
import kotlin.math.min

/**
 * On-device cloud identification: RF-DETR detector → per-box DINOv3 ViT-S features → stage-2 head.
 * Mirrors ml/export_app_models.py:run_photo. Returns raw scores; the JS side (src/classification/ondevice)
 * applies calibration, thresholds and the WMO validation gate.
 */
class SkySightMlModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  private class Config(json: JSONObject) {
    val detInput = json.getInt("detInput")
    val detMean = floats(json.getJSONArray("detMean"))
    val detStd = floats(json.getJSONArray("detStd"))
    val vitInput = json.getInt("vitInput")
    val vitMean = floats(json.getJSONArray("vitMean"))
    val vitStd = floats(json.getJSONArray("vitStd"))
    val scoreThreshold = json.getDouble("scoreThreshold").toFloat()
    val nmsIou = json.getDouble("nmsIou").toFloat()
    val topK = json.getInt("topK")
    val cropPadding = json.getDouble("cropPadding").toFloat()
    /** For each detector class, its index in the head's genus one-hot (−1 if none). */
    val genusIndex = json.getJSONArray("genusIndex").let { a -> IntArray(a.length()) { a.getInt(it) } }
    val numGenera = json.getInt("numGenera")
    val threads = json.optInt("threads", 4)
    companion object {
      fun floats(a: JSONArray) = FloatArray(a.length()) { a.getDouble(it).toFloat() }
    }
  }

  private val env: OrtEnvironment by lazy { OrtEnvironment.getEnvironment() }
  private var detector: OrtSession? = null
  private var backbone: OrtSession? = null
  private var head: OrtSession? = null
  private var config: Config? = null
  private val lock = Any()

  override fun definition() = ModuleDefinition {
    Name("SkySightMl")

    /** dir: folder (file:// URI or path) holding detector.onnx, backbone.onnx, head.onnx. */
    AsyncFunction("load") { dir: String, configJson: String ->
      synchronized(lock) {
        unload()
        val c = Config(JSONObject(configJson))
        val base = File(dir.removePrefix("file://"))
        val opts = OrtSession.SessionOptions().apply {
          setIntraOpNumThreads(c.threads)
          setOptimizationLevel(OrtSession.SessionOptions.OptLevel.ALL_OPT)
        }
        detector = env.createSession(File(base, "detector.onnx").absolutePath, opts)
        backbone = env.createSession(File(base, "backbone.onnx").absolutePath, opts)
        head = env.createSession(File(base, "head.onnx").absolutePath, opts)
        config = c
      }
      true
    }

    AsyncFunction("isLoaded") { synchronized(lock) { config != null } }

    AsyncFunction("unload") { synchronized(lock) { unload() }; true }

    /** Analyse each photo independently. Returns a JSON string (see AnalyzeResult in index.ts). */
    AsyncFunction("analyze") { photoUris: List<String> ->
      synchronized(lock) {
        val c = config ?: throw IllegalStateException("Models are not loaded")
        val photos = JSONArray()
        for (uri in photoUris) photos.put(analyzePhoto(uri, c))
        JSONObject().put("photos", photos).toString()
      }
    }
  }

  private fun unload() {
    detector?.close(); backbone?.close(); head?.close()
    detector = null; backbone = null; head = null; config = null
  }

  private class Box(val q: Int, val cls: Int, val score: Float, val xyxy: FloatArray)

  private fun analyzePhoto(uri: String, c: Config): JSONObject {
    val t0 = System.nanoTime()
    val img = Preprocess.load(context, uri)
    val t1 = System.nanoTime()

    // ---- detector ----
    val (dets, logits) = run(detector!!, mapOf("input" to Preprocess.detectorInput(img, c.detInput, c.detMean, c.detStd)),
      mapOf("input" to longArrayOf(1, 3, c.detInput.toLong(), c.detInput.toLong()))).let {
      @Suppress("UNCHECKED_CAST")
      Pair((it[0] as Array<Array<FloatArray>>)[0], (it[1] as Array<Array<FloatArray>>)[0])
    }
    val nq = logits.size; val nc = logits[0].size
    val probs = Array(nq) { q -> FloatArray(nc) { k -> (1.0 / (1.0 + exp(-logits[q][k].toDouble()))).toFloat() } }
    val order = (0 until nq * nc).sortedByDescending { probs[it / nc][it % nc] }.take(c.topK)
    val cands = order.map { idx ->
      val q = idx / nc; val (cx, cy, w, h) = dets[q].let { arrayOf(it[0], it[1], it[2], it[3]) }
      Box(q, idx % nc, probs[q][idx % nc], floatArrayOf(
        (cx - w / 2).coerceIn(0f, 1f), (cy - h / 2).coerceIn(0f, 1f), (cx + w / 2).coerceIn(0f, 1f), (cy + h / 2).coerceIn(0f, 1f)))
    }
    val kept = ArrayList<Box>()
    for (b in cands) if (kept.none { iou(it.xyxy, b.xyxy) > c.nmsIou }) kept.add(b)
    var boxes = kept.filter { it.score >= c.scoreThreshold }
    if (boxes.isEmpty() && cands.isNotEmpty()) boxes = listOf(cands[0])
    val t2 = System.nanoTime()

    // ---- stage 2: photo feature once, then one per box ----
    val photoFeat = feature(img, c)
    val n = boxes.size
    val dim = photoFeat.size
    val cropFeat = FloatArray(n * dim); val photoRep = FloatArray(n * dim); val genus = FloatArray(n * c.numGenera)
    boxes.forEachIndexed { i, b ->
      feature(Preprocess.crop(img, b.xyxy, c.cropPadding), c).copyInto(cropFeat, i * dim)
      photoFeat.copyInto(photoRep, i * dim)
      val g = if (b.cls < c.genusIndex.size) c.genusIndex[b.cls] else -1
      if (g >= 0) genus[i * c.numGenera + g] = 1f
    }
    val t3 = System.nanoTime()
    val outs = if (n > 0) run(head!!, mapOf("crop_feat" to cropFeat, "photo_feat" to photoRep, "genus" to genus),
      mapOf("crop_feat" to longArrayOf(n.toLong(), dim.toLong()), "photo_feat" to longArrayOf(n.toLong(), dim.toLong()),
        "genus" to longArrayOf(n.toLong(), c.numGenera.toLong()))) else null
    val t4 = System.nanoTime()

    val arr = JSONArray()
    boxes.forEachIndexed { i, b ->
      @Suppress("UNCHECKED_CAST")
      fun row(k: Int) = JSONArray((outs!![k] as Array<FloatArray>)[i].map { it.toDouble() })
      arr.put(JSONObject()
        .put("box", JSONArray(b.xyxy.map { it.toDouble() }))
        .put("cls", b.cls)
        .put("score", b.score.toDouble())
        .put("probs", JSONArray(probs[b.q].map { it.toDouble() }))
        .put("speciesLogits", row(0)).put("varietyLogits", row(1)).put("featureLogits", row(2)))
    }
    val ms = { a: Long, b: Long -> (b - a) / 1_000_000.0 }
    return JSONObject().put("width", img.width).put("height", img.height).put("boxes", arr)
      .put("timings", JSONObject().put("decode", ms(t0, t1)).put("detector", ms(t1, t2)).put("backbone", ms(t2, t3)).put("head", ms(t3, t4)))
  }

  private fun feature(img: Rgb, c: Config): FloatArray {
    val x = Preprocess.backboneInput(img, c.vitInput, c.vitMean, c.vitStd)
    val out = run(backbone!!, mapOf("input" to x), mapOf("input" to longArrayOf(1, 3, c.vitInput.toLong(), c.vitInput.toLong())))
    @Suppress("UNCHECKED_CAST")
    return (out[0] as Array<FloatArray>)[0]
  }

  /** Runs a session; returns each output's value (Java arrays) in output order. */
  private fun run(s: OrtSession, inputs: Map<String, FloatArray>, shapes: Map<String, LongArray>): List<Any> {
    val tensors = inputs.mapValues { (k, v) -> OnnxTensor.createTensor(env, FloatBuffer.wrap(v), shapes.getValue(k)) }
    try {
      s.run(tensors).use { res -> return (0 until res.size()).map { res.get(it).value } }
    } finally {
      tensors.values.forEach { it.close() }
    }
  }

  private fun iou(a: FloatArray, b: FloatArray): Float {
    val ix = max(0f, min(a[2], b[2]) - max(a[0], b[0])); val iy = max(0f, min(a[3], b[3]) - max(a[1], b[1]))
    val inter = ix * iy
    val u = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter
    return if (u > 0) inter / u else 0f
  }
}
