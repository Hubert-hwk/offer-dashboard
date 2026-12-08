#!/usr/bin/env bash
# 把本地服务装成 systemd 用户服务：开机（登录）自动启动，退出登录也不停
# 卸载： ./install-service.sh uninstall
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
UNIT_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
UNIT="$UNIT_DIR/offer-dashboard.service"

if [[ "${1:-install}" == "uninstall" ]]; then
  systemctl --user disable --now offer-dashboard.service 2>/dev/null || true
  rm -f "$UNIT"
  systemctl --user daemon-reload
  echo "已卸载"
  exit 0
fi

mkdir -p "$UNIT_DIR"
sed "s|%h/offer-dashboard|$DIR|g" "$DIR/offer-dashboard.service" > "$UNIT"
systemctl --user daemon-reload
systemctl --user enable --now offer-dashboard.service
# 允许用户未登录时也保持运行（可选，需要 sudo 时脚本会提示跳过）
loginctl enable-linger "$USER" 2>/dev/null || true

sleep 0.6
systemctl --user --no-pager --lines=3 status offer-dashboard.service || true
echo
echo "已安装：http://localhost:8000"
echo "常用命令：systemctl --user restart offer-dashboard   /   journalctl --user -u offer-dashboard -f"
