"""Bakes the compact lens data used by SOLBE Web from the prescriptions in depth_generator/optical_sim.

The iOS app imports ~160 MB lens packs that are not in this repository. This traces the same three lenses with the
same ray tracer, on a coarser grid: one focus plane, 9 defocus steps, 4 field heights, 48 px kernels, 8 bits.

    pip install numpy scipy && python web/scripts/bake-lenses.py
"""
import json
import os
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

for v in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS"):
    os.environ.setdefault(v, "1")
ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "depth_generator/optical_sim/src"))
import numpy as np  # noqa: E402
from optical_sim import hc_baker as hb  # noqa: E402
from optical_sim import hc_prescriptions as hp  # noqa: E402

K, GRID = 48, 420
FIELDS = (0.0, 0.45, 0.75, 1.0)
STEPS = (8, 6, 4, 2)  # indices into the positive half of the defocus axis
hb.KERNEL_SIZE = K


def job(a):
    hb.KERNEL_SIZE = K
    key, focus, f, coc, h = a
    psf, extent, _ = hb.trace_hc_slice(key, focus, f, coc, h, grid_res=GRID)
    return psf[..., :3].astype(np.float32), extent


def main():
    out = ROOT / "web/lenses"
    out.mkdir(exist_ok=True)
    index = []
    with ProcessPoolExecutor() as ex:
        for key in hp.HC_LENS_KEYS:
            rx, fs = hp.HC_PRESCRIPTIONS[key], hp.hc_equiv_f_numbers(key)
            pos = [rx.coc_positive_axis_mm[i] for i in STEPS]
            axis = [-x for x in pos] + pos[::-1]
            focus = hp.hc_focus_distances_m(key)[1] * 1e3
            jobs = [(key, focus, f, c, h) for f in fs for c in axis for h in FIELDS]
            done = list(ex.map(job, jobs, chunksize=2))
            shape = (len(fs), len(axis), len(FIELDS))
            data, extent = np.stack([d[0] for d in done]), np.array([d[1] for d in done]).reshape(shape)
            peak = data.max(axis=(1, 2, 3), keepdims=True)
            # Square-root coding keeps the faint outer rim in 8 bits.
            (out / f"{key}.bin").write_bytes(np.round(np.sqrt(np.clip(data / peak, 0, 1)) * 255).astype(np.uint8).tobytes())
            flux = [hb.compute_relative_flux_curve(key, focus, f) for f in fs]
            index.append({
                "id": key, "name": rx.name, "patent": rx.patent,
                "focal": round(float(hp.hc_equiv_infinity_efl_mm(key)), 3), "minFocus": rx.min_focus_distance_m,
                "kernel": K, "fNumbers": [round(x, 3) for x in fs], "defocusMM": axis, "fields": FIELDS,
                "extentMM": np.round(extent, 5).tolist(),
                "fluxFields": list(hb.FIELD_HEIGHTS_NORM), "flux": np.round(np.array(flux), 4).tolist(),
            })
            print(key, data.shape, "sum", data.sum(axis=(1, 2)).min(), data.sum(axis=(1, 2)).max(), flush=True)
    (out / "lenses.json").write_text(json.dumps(index, separators=(",", ":")))


if __name__ == "__main__":
    main()
