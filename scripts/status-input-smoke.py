"""Compatibility entry point for the status interaction regression."""
import runpy
from pathlib import Path
runpy.run_path(str(Path(__file__).with_name('optimistic-status-smoke.py')),run_name='__main__')
