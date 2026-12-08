#!/usr/bin/env bash
# 启动 / 重启 Offer 对比看板的本地服务
#   ./start.sh          启动（已在运行则重启，默认只监听本机）
#   LAN=1 ./start.sh    允许局域网访问（无鉴权，仅限可信网络）
#   ./start.sh stop     停止
#   ./start.sh status   查看状态
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PORT="${PORT:-8000}"
PID_FILE="$DIR/.server.pid"
LOG_FILE="$DIR/.server.log"

is_running() {
  [[ -f "$PID_FILE" ]] && kill -0 "$(cat "$PID_FILE")" 2>/dev/null
}

stop_server() {
  # 先按 pid 文件停
  if is_running; then
    kill "$(cat "$PID_FILE")" 2>/dev/null || true
    sleep 0.4
    is_running && kill -9 "$(cat "$PID_FILE")" 2>/dev/null || true
    rm -f "$PID_FILE"
  fi
  # 再清理占用该端口的旧 python http.server（历史启动方式）
  if command -v fuser >/dev/null 2>&1; then
    fuser -k "$PORT/tcp" 2>/dev/null || true
  fi
}

case "${1:-start}" in
  stop)
    stop_server
    echo "已停止"
    exit 0
    ;;
  status)
    if is_running; then
      echo "运行中：pid $(cat "$PID_FILE")  http://localhost:$PORT"
    elif curl -sf -o /dev/null "http://localhost:$PORT/api/health"; then
      echo "端口 $PORT 有服务在跑（不是本脚本启动的）"
    else
      echo "未运行"
      exit 1
    fi
    exit 0
    ;;
esac

stop_server
cd "$DIR"
nohup python3 serve.py --port "$PORT" ${LAN:+--lan} >>"$LOG_FILE" 2>&1 &
echo $! >"$PID_FILE"

for _ in $(seq 1 40); do
  if curl -sf -o /dev/null "http://localhost:$PORT/api/health"; then
    echo "已启动：http://localhost:$PORT"
    grep -E "局域网|数据文件" "$LOG_FILE" | tail -2 || true
    exit 0
  fi
  sleep 0.1
done

echo "启动失败，日志：$LOG_FILE" >&2
tail -20 "$LOG_FILE" >&2
exit 1
