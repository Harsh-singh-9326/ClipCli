import math
import os
import subprocess
import wave
import numpy as np

SR = 48000
BPM = 138.0
BEAT_SEC = 60.0 / BPM  # ~0.43478s


def write_wav(path: str, audio: np.ndarray) -> None:
    clipped = np.clip(audio, -0.98, 0.98)
    pcm = (clipped * 32767.0).astype(np.int16)
    with wave.open(path, "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.tobytes())


def midi_to_hz(m: float) -> float:
    return 440.0 * (2.0 ** ((m - 69.0) / 12.0))


def add_kick(buf: np.ndarray, t0: float, amp: float = 0.55) -> None:
    dur = 0.24
    i0 = int(t0 * SR)
    i1 = min(len(buf), i0 + int(dur * SR))
    if i1 <= i0:
        return
    lt = np.arange(i1 - i0, dtype=np.float32) / SR
    freq = 46.0 + 115.0 * np.exp(-lt * 28.0)
    phase = 2.0 * np.pi * np.cumsum(freq) / SR
    env = np.exp(-lt * 12.0) * np.minimum(lt / 0.003, 1.0)
    sig = np.tanh(1.5 * np.sin(phase) * env) * amp
    buf[i0:i1, 0] += sig
    buf[i0:i1, 1] += sig


def add_snare(buf: np.ndarray, t0: float, amp: float = 0.32, rng=None) -> None:
    dur = 0.16
    i0 = int(t0 * SR)
    i1 = min(len(buf), i0 + int(dur * SR))
    if i1 <= i0:
        return
    lt = np.arange(i1 - i0, dtype=np.float32) / SR
    noise = rng.uniform(-1.0, 1.0, size=(i1 - i0,)).astype(np.float32)
    tone = np.sin(2.0 * np.pi * 195.0 * lt) * np.exp(-lt * 24.0)
    env = np.exp(-lt * 20.0) * np.minimum(lt / 0.002, 1.0)
    sig = (0.72 * noise * env + 0.38 * tone) * amp
    buf[i0:i1, 0] += sig
    buf[i0:i1, 1] += sig * 0.96


def add_hat(buf: np.ndarray, t0: float, amp: float = 0.11, open_hat: bool = False, rng=None) -> None:
    dur = 0.14 if open_hat else 0.045
    i0 = int(t0 * SR)
    i1 = min(len(buf), i0 + int(dur * SR))
    if i1 <= i0:
        return
    lt = np.arange(i1 - i0, dtype=np.float32) / SR
    noise = rng.uniform(-1.0, 1.0, size=(i1 - i0,)).astype(np.float32)
    # Simple high-pass via 1-sample diff
    hp = np.diff(noise, prepend=0.0)
    decay = 16.0 if open_hat else 62.0
    sig = hp * np.exp(-lt * decay) * amp
    buf[i0:i1, 0] += sig
    buf[i0:i1, 1] += sig


def add_sfx_impact(buf: np.ndarray, t0: float, amp: float = 0.45) -> None:
    dur = 0.45
    i0 = int(t0 * SR)
    i1 = min(len(buf), i0 + int(dur * SR))
    if i1 <= i0:
        return
    lt = np.arange(i1 - i0, dtype=np.float32) / SR
    freq = 92.0 * np.exp(-lt * 3.8) + 34.0
    phase = 2.0 * np.pi * np.cumsum(freq) / SR
    sig = np.sin(phase) * np.exp(-lt * 6.0) * np.minimum(lt / 0.004, 1.0) * amp
    buf[i0:i1, 0] += sig
    buf[i0:i1, 1] += sig


def add_sfx_chime(buf: np.ndarray, t0: float, f1: float = 880.0, f2: float = 1318.5, amp: float = 0.22) -> None:
    for idx, f in enumerate((f1, f2)):
        start = t0 + idx * 0.055
        dur = 0.22
        i0 = int(start * SR)
        i1 = min(len(buf), i0 + int(dur * SR))
        if i1 <= i0:
            continue
        lt = np.arange(i1 - i0, dtype=np.float32) / SR
        sig = (np.sin(2.0 * np.pi * f * lt) + 0.25 * np.sin(4.0 * np.pi * f * lt)) * np.exp(-lt * 14.0) * amp
        buf[i0:i1, 0] += sig
        buf[i0:i1, 1] += sig


def build_track(duration: float, out_wav: str, sfx_times: dict) -> None:
    n = int(SR * duration)
    t = np.arange(n, dtype=np.float32) / SR
    rng = np.random.default_rng(42)

    music = np.zeros((n, 2), dtype=np.float32)

    # Minor driving synth bass progression (D minor -> Bb -> C -> A)
    roots = [38, 34, 36, 33]  # D2, Bb1, C2, A1
    arp_notes = [
        [62, 65, 69, 74],
        [58, 62, 65, 70],
        [60, 64, 67, 72],
        [57, 61, 64, 69],
    ]

    total_beats = int(math.ceil(duration / BEAT_SEC))
    for b in range(total_beats):
        tb = b * BEAT_SEC
        if tb >= duration:
            break
        bar_idx = (b // 4) % len(roots)
        beat_in_bar = b % 4

        # Kick on 0, 2 (and syncopated 2.5 in bars 1, 3)
        if beat_in_bar in (0, 2):
            add_kick(music, tb, 0.52)
        if beat_in_bar == 2 and (b // 4) % 2 == 1:
            add_kick(music, tb + BEAT_SEC * 0.5, 0.40)

        # Snare/clap on 1, 3
        if beat_in_bar in (1, 3):
            add_snare(music, tb, 0.28, rng=rng)

        # Crisp 16th hi-hats
        for sub in range(4):
            th = tb + sub * (BEAT_SEC / 4.0)
            if th < duration:
                add_hat(music, th, 0.095 if sub % 2 == 0 else 0.055, open_hat=(sub == 2 and beat_in_bar == 3), rng=rng)

        # 8th-note driving synth bass + plucky arp
        for eighth in range(2):
            te = tb + eighth * (BEAT_SEC / 2.0)
            if te >= duration:
                break
            dur_e = min(BEAT_SEC * 0.45, duration - te)
            i0 = int(te * SR)
            i1 = min(n, i0 + int(dur_e * SR))
            if i1 <= i0:
                continue
            lt = np.arange(i1 - i0, dtype=np.float32) / SR
            f_bass = midi_to_hz(roots[bar_idx])
            saw_bass = (2.0 * ((lt * f_bass) % 1.0) - 1.0) * 0.35 + np.sin(2.0 * np.pi * f_bass * lt) * 0.65
            env_b = np.exp(-lt * 6.5) * np.minimum(lt / 0.005, 1.0)
            music[i0:i1, 0] += saw_bass * env_b * 0.24
            music[i0:i1, 1] += saw_bass * env_b * 0.24

            note = arp_notes[bar_idx][(b * 2 + eighth) % 4]
            f_arp = midi_to_hz(note)
            arp_l = np.sin(2.0 * np.pi * f_arp * lt) + 0.3 * np.sin(2.0 * np.pi * (f_arp * 2.0) * lt)
            arp_r = np.sin(2.0 * np.pi * (f_arp * 1.003) * lt) + 0.3 * np.sin(2.0 * np.pi * (f_arp * 2.006) * lt)
            env_a = np.exp(-lt * 11.0) * np.minimum(lt / 0.003, 1.0)
            music[i0:i1, 0] += arp_l * env_a * 0.14
            music[i0:i1, 1] += arp_r * env_a * 0.14

    # Synced SFX hits
    for ts in sfx_times.get("impacts", []):
        add_sfx_impact(music, ts, 0.45)
    for ts in sfx_times.get("chimes", []):
        add_sfx_chime(music, ts, 880.0, 1318.5, 0.22)

    # Smooth fade-out on final 0.35s for clean loop
    fade_len = int(0.35 * SR)
    if fade_len < n:
        fade = np.linspace(1.0, 0.0, fade_len, dtype=np.float32)[:, None]
        music[-fade_len:] *= fade

    raw_wav = out_wav + ".raw.wav"
    write_wav(raw_wav, music)

    # Master to -14 LUFS with true-peak limiter via ffmpeg
    subprocess.run(
        [
            "/usr/bin/ffmpeg",
            "-y",
            "-i",
            raw_wav,
            "-af",
            "alimiter=limit=0.92,loudnorm=I=-14:TP=-1.5:LRA=9",
            "-ar",
            str(SR),
            "-ac",
            "2",
            out_wav,
        ],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    os.remove(raw_wav)
    print(f"Built mastered audio ({duration:.1f}s) -> {out_wav}")


def main() -> None:
    os.makedirs("ads/build/audio", exist_ok=True)
    build_track(
        16.0,
        "ads/build/audio/x_16s.wav",
        sfx_times={
            "impacts": [0.05, 1.85, 7.05, 13.05],
            "chimes": [3.2, 5.4, 10.6, 13.2],
        },
    )
    build_track(
        20.0,
        "ads/build/audio/linkedin_20s.wav",
        sfx_times={
            "impacts": [0.05, 2.0, 8.0, 15.0],
            "chimes": [3.8, 6.2, 12.2, 15.2],
        },
    )


if __name__ == "__main__":
    main()
