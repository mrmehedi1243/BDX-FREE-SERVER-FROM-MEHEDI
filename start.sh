#!/bin/bash
set -e
echo "[BDX] Installing Python dependencies..."
python3 -m pip install -r requirements.txt -q --break-system-packages 2>&1 | grep -v "already satisfied" | head -10
echo "[BDX] Starting Flask server on port ${PORT:-20856}..."
python3 app.py
