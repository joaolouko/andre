#!/usr/bin/env bash
# ============================================================
#  Para o sistema Gestão de Espaços iniciado por ./start-all.sh
#
#  Uso:
#    ./stop-all.sh            para API, frontend e o MongoDB que o start-all subiu
#    ./stop-all.sh --keep-db  para só API e frontend, mantendo o MongoDB ativo
#
#  Os dados do MongoDB são preservados (volume Docker ou pasta ./mongo-data).
# ============================================================
set -uo pipefail

BASE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$BASE_DIR/.run"
KEEP_DB=false
[ "${1:-}" = "--keep-db" ] && KEEP_DB=true

kill_tree() {
    # Encerra um processo e todos os descendentes.
    local pid="$1" child
    for child in $(pgrep -P "$pid" 2>/dev/null); do
        kill_tree "$child"
    done
    kill -TERM "$pid" 2>/dev/null || true
}

stop_pidfile() {
    local name="$1" file="$RUN_DIR/$1.pid" pid
    [ -f "$file" ] || return 0
    pid="$(cat "$file")"
    if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
        echo "Parando $name (PID $pid)..."
        # Iniciado com setsid: o PID é também o grupo de processos.
        kill -TERM -- "-$pid" 2>/dev/null || true
        kill_tree "$pid"
        for _ in 1 2 3 4 5 6 7 8 9 10; do
            kill -0 "$pid" 2>/dev/null || break
            sleep 0.5
        done
        kill -KILL -- "-$pid" 2>/dev/null || kill -KILL "$pid" 2>/dev/null || true
    fi
    rm -f "$file"
}

stop_pidfile frontend
stop_pidfile api

if [ "$KEEP_DB" = false ] && [ -f "$RUN_DIR/mongo.mode" ]; then
    case "$(cat "$RUN_DIR/mongo.mode")" in
        docker)
            echo "Parando o container do MongoDB (os dados ficam no volume)..."
            if docker compose version >/dev/null 2>&1; then
                (cd "$BASE_DIR" && docker compose stop mongo)
            else
                (cd "$BASE_DIR" && docker-compose stop mongo)
            fi
            ;;
        local)
            stop_pidfile mongod
            ;;
    esac
    rm -f "$RUN_DIR/mongo.mode"
fi

echo "Pronto."
