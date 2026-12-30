"""One sound file per spoken line with the open Kokoro voice "Heart" (Apache 2.0), and the length of each. Only lines that changed are spoken again.
Run from the project folder with a Python that has kokoro-onnx: python video/voice.py <folder with model_quantized.onnx and voices.npz>"""
import json, pathlib, subprocess, sys, tempfile, wave
import numpy as np, onnxruntime as ort
from kokoro_onnx import Kokoro
M, vo, VOICE, SPEED = pathlib.Path(sys.argv[1]), pathlib.Path('video/vo'), 'af_heart', 1.0
o = ort.SessionOptions(); o.intra_op_num_threads = 2
k = Kokoro.from_session(ort.InferenceSession(str(M / 'model_quantized.onnx'), o, providers=['CPUExecutionProvider']), str(M / 'voices.npz'))
lines, f = json.load(open('video/lines.json')), vo / 'times.json'
old, out = json.load(open(f)) if f.exists() else {}, {}
for l in lines:
    to = vo / f"{l['id']}.wav"; was = old.get(l['id'], {})
    if not (to.exists() and was.get('say') == l['say'] and was.get('voice') == VOICE and was.get('speed') == SPEED):
        a, rate = k.create(l['say'], voice=VOICE, speed=SPEED, lang='en-us')
        a = np.asarray(a, np.float32); on = np.flatnonzero(np.abs(a) > 0.01); a = a[max(on[0] - 480, 0): on[-1] + 2400]
        a = a * min(0.09 / np.sqrt(np.mean(a[np.abs(a) > 0.01] ** 2)), 0.85 / np.abs(a).max())
        with tempfile.NamedTemporaryFile(suffix='.wav') as t:
            with wave.open(t.name, 'wb') as w: w.setnchannels(1); w.setsampwidth(2); w.setframerate(rate); w.writeframes((a * 32767).astype('<i2').tobytes())
            subprocess.run(['afconvert', '-f', 'WAVE', '-d', 'LEI16@44100', t.name, str(to)], check=True)
    with wave.open(str(to)) as w: r = w.getframerate(); a = np.abs(np.frombuffer(w.readframes(w.getnframes()), '<i2') / 32767); s = len(a) / r
    # Each caption starts where its sentence does: the end of the pause nearest to where its share of the text begins.
    n = r // 100; on = np.flatnonzero(a[:len(a) // n * n].reshape(-1, n).max(1) > .03); back = [y / 100 for x, y in zip(on, on[1:]) if y - x > 13]
    parts = l['cap'].split('|'); size = sum(map(len, parts)); caps = [0.0]
    for i in range(1, len(parts)): at = s * sum(map(len, parts[:i])) / size; caps.append(round(float(min(back, key=lambda b: abs(b - at))), 2))
    assert caps == sorted(set(caps)), (l['id'], caps)
    out[l['id']] = {'say': l['say'], 'seconds': round(s, 4), 'caps': caps, 'voice': VOICE, 'speed': SPEED}; print(l['id'], f'{s:.2f}', caps)
json.dump(out, open(f, 'w'), indent=1); print('total', round(sum(x['seconds'] for x in out.values()), 1))
