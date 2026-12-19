"""Runs the Ride Mode logic tests (tests/ride_core.test.js) with Node, if Node is installed."""
import os
import shutil
import subprocess

import pytest


@pytest.mark.skipif(shutil.which("node") is None, reason="Node.js not installed")
def test_ride_core_js():
    here = os.path.dirname(__file__)
    r = subprocess.run(["node", "--test", os.path.join(here, "ride_core.test.js")], capture_output=True, text=True, timeout=120)
    assert r.returncode == 0, r.stdout[-3000:] + r.stderr[-2000:]


@pytest.mark.skipif(shutil.which("node") is None, reason="Node.js not installed")
def test_speech_queue_js():
    here = os.path.dirname(__file__)
    r = subprocess.run(["node", "--test", os.path.join(here, "speech.test.js")], capture_output=True, text=True, timeout=120)
    assert r.returncode == 0, r.stdout[-3000:] + r.stderr[-2000:]


@pytest.mark.skipif(shutil.which("node") is None, reason="Node.js not installed")
def test_bike_buzz_js():
    here = os.path.dirname(__file__)
    r = subprocess.run(["node", "--test", os.path.join(here, "bike_buzz.test.js")], capture_output=True, text=True, timeout=120)
    assert r.returncode == 0, r.stdout[-3000:] + r.stderr[-2000:]
