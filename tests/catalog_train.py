"""Test-only fault injection and private checkpoint verification in the generated stack."""

import hmac
import subprocess
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HERE = Path(__file__).parent


def browser_check(script, studio, compose, operator, scratch, chrome):
    end = str(int(time.time()) + 300)
    pair = (
        end
        + "."
        + hmac.digest(operator.encode(), f"pair/{end}".encode(), "sha256").hex()
    )
    with (
        ThreadPoolExecutor(max_workers=1) as pool,
        subprocess.Popen(
            ["node", script, studio, chrome or ""],
            cwd=scratch,
            text=True,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
        ) as browser,
    ):
        browser.stdin.write(pair + "\n")
        browser.stdin.flush()
        run = None
        for line in browser.stdout:
            action = line.strip()
            if action not in {
                "SCORE_ERROR",
                "CRASH",
                "CANCEL",
                "MISSING",
                "START",
                "STOP",
                "RESTART",
            }:
                print(action, flush=True)
                continue
            if run:
                run.result(timeout=90)
                run = None
            if action == "START":
                compose("up", "-d", "--no-deps", "trainer")
            elif action == "STOP":
                compose("stop", "trainer")
            elif action == "RESTART":
                compose("restart", "--timeout", "1", "api")
            else:
                run = pool.submit(
                    compose,
                    "run",
                    "--rm",
                    "--no-deps",
                    "-T",
                    "-e",
                    "TRAIN_TEST=" + action,
                    "--entrypoint",
                    "python",
                    "trainer",
                    "-",
                    data=(
                        HERE
                        / (
                            "catalog_train_fault.py"
                            if script == "train.mjs"
                            else "catalog_score_fault.py"
                        )
                    ).read_bytes(),
                )
            browser.stdin.write("OK\n")
            browser.stdin.flush()
        if run:
            run.result(timeout=90)
        browser.stdin.close()
        assert browser.wait(timeout=10) == 0, "Training browser failed"


def check(studio, compose, operator, scratch, chrome):
    browser_check("train.mjs", studio, compose, operator, scratch, chrome)
    compose(
        "exec",
        "-T",
        "postgres",
        "psql",
        "-U",
        "signlab",
        "-v",
        "ON_ERROR_STOP=1",
        data=(HERE / "catalog_train.sql").read_bytes(),
    )
    docs = compose(
        "exec",
        "-T",
        "postgres",
        "psql",
        "-U",
        "signlab",
        "-Atc",
        "SELECT jsonb_agg(manifest) FROM fit_result",
        capture=True,
    )
    compose(
        "exec",
        "-T",
        "trainer",
        "python",
        "-c",
        (HERE / "catalog_train_reload.py").read_text(),
        data=docs,
    )

    browser_check("evaluate.mjs", studio, compose, operator, scratch, chrome)
    compose(
        "exec",
        "-T",
        "postgres",
        "psql",
        "-U",
        "signlab",
        "-v",
        "ON_ERROR_STOP=1",
        data=(HERE / "catalog_score.sql").read_bytes(),
    )

    results = compose(
        "exec",
        "-T",
        "postgres",
        "psql",
        "-U",
        "signlab",
        "-Atc",
        "SELECT jsonb_agg(jsonb_build_object('pin',artifact_id,'body',manifest)) FROM score_result",
        capture=True,
    )
    compose(
        "exec",
        "-T",
        "trainer",
        "python",
        "-c",
        (HERE / "catalog_score_reload.py").read_text(),
        data=results,
    )
