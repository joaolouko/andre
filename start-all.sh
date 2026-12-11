#!/usr/bin/env bash
# ============================================================
#  Inicia o sistema Gestão de Espaços no Linux (ou macOS)
#
#  Uso:
#    ./start-all.sh             sobe MongoDB, API e frontend e mostra os logs
#                               (Ctrl+C para parar API e frontend)
#    ./start-all.sh --detach    deixa tudo rodando em segundo plano
#                               (pare com ./stop-all.sh)
#    ./start-all.sh --install   força reinstalar as dependências (npm ci)
#
#  MongoDB: usa o que já estiver na porta 27017; senão sobe o container
#  do docker-compose.yml; senão tenta um mongod instalado localmente.
#  Para forçar um modo: MONGO_MODE=docker|local ./start-all.sh
# ============================================================
set -euo pipefail

BASE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
API_DIR="$BASE_DIR/api"
FRONT_DIR="$BASE_DIR/frontend"
RUN_DIR="$BASE_DIR/.run"
LOG_DIR="$BASE_DIR/logs"
MONGO_PORT="${MONGO_PORT:-27017}"
MONGO_MODE="${MONGO_MODE:-auto}"

DETACH=false
FORCE_INSTALL=false
for arg in "$@"; do
    case "$arg" in
        -d | --detach) DETACH=true ;;
        -i | --install) FORCE_INSTALL=true ;;
        -h | --help)
            sed -n '2,15p' "$0" | sed 's/^#  \{0,1\}//'
            exit 0
            ;;
        *)
            echo "Opção desconhecida: $arg (use --help)" >&2
            exit 1
            ;;
    esac
done

if [ -t 1 ]; then
    C_CYAN=$'\e[36m' C_YELLOW=$'\e[33m' C_RED=$'\e[31m' C_GREEN=$'\e[32m' C_RESET=$'\e[0m'
else
    C_CYAN='' C_YELLOW='' C_RED='' C_GREEN='' C_RESET=''
fi
info() { echo "${C_YELLOW}==> $*${C_RESET}"; }
ok() { echo "${C_GREEN}    $*${C_RESET}"; }
fail() {
    echo "${C_RED}ERRO: $*${C_RESET}" >&2
    exit 1
}

port_open() {
    (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null
}

wait_for_port() {
    local port="$1" seconds="$2" i
    for ((i = 0; i < seconds; i++)); do
        port_open "$port" && return 0
        sleep 1
    done
    return 1
}

echo "${C_CYAN}============================================================${C_RESET}"
echo "${C_CYAN}  INICIANDO SISTEMA - GESTAO DE ESPACOS${C_RESET}"
echo "${C_CYAN}============================================================${C_RESET}"

# ---------------------------------------------------------------- Node.js
info "Verificando Node.js e npm..."
command -v node >/dev/null 2>&1 || fail "Node.js não encontrado. Instale o Node.js 20.9+ (recomendado via nvm: https://github.com/nvm-sh/nvm)."
command -v npm >/dev/null 2>&1 || fail "npm não encontrado. Instale o npm junto com o Node.js 20.9+."
if ! node -e '
const [maj, min] = process.versions.node.split(".").map(Number);
process.exit(maj > 20 || (maj === 20 && min >= 9) ? 0 : 1);
'; then
    fail "Node.js $(node -v) é antigo demais; o Next.js exige 20.9 ou superior. Ex.: nvm install --lts && nvm use --lts"
fi
ok "Node.js $(node -v), npm $(npm -v)"

# ---------------------------------------------------------------- .env
info "Verificando arquivos de configuração..."
if [ ! -f "$API_DIR/.env" ]; then
    cp "$API_DIR/.env.example" "$API_DIR/.env"
    secret="$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")"
    sed -i.bak "s|^JWT_SECRET=.*|JWT_SECRET=$secret|" "$API_DIR/.env" && rm -f "$API_DIR/.env.bak"
    ok "api/.env criado a partir do exemplo, com um JWT_SECRET aleatório."
fi
if [ ! -f "$FRONT_DIR/.env.local" ] && [ ! -f "$FRONT_DIR/.env" ]; then
    cp "$FRONT_DIR/.env.example" "$FRONT_DIR/.env.local"
    ok "frontend/.env.local criado a partir do exemplo."
fi
# Lê a URI do MongoDB configurada (só para mostrar ao usuário).
mongo_uri="$(grep -E '^MONGODB_URI=' "$API_DIR/.env" | tail -n 1 | cut -d= -f2- || true)"
mongo_uri="${mongo_uri:-mongodb://127.0.0.1:27017}"

# ---------------------------------------------------------------- dependências
needs_install() {
    local dir="$1"
    [ "$FORCE_INSTALL" = true ] && return 0
    [ -d "$dir/node_modules" ] || return 0
    # node_modules copiado do Windows não funciona no Linux (binários nativos do Next/Tailwind).
    if compgen -G "$dir/node_modules/@next/swc-win32-*" >/dev/null ||
        compgen -G "$dir/node_modules/lightningcss-win32-*" >/dev/null; then
        echo "    node_modules em $(basename "$dir") foi instalado no Windows; reinstalando para este sistema."
        return 0
    fi
    return 1
}
for dir in "$API_DIR" "$FRONT_DIR"; do
    if needs_install "$dir"; then
        info "Instalando dependências em $(basename "$dir") (npm ci)..."
        rm -rf "$dir/node_modules"
        (cd "$dir" && npm ci) || fail "npm ci falhou em $(basename "$dir")."
    fi
done

# ---------------------------------------------------------------- MongoDB
mkdir -p "$RUN_DIR" "$LOG_DIR"

compose_cmd() {
    if docker compose version >/dev/null 2>&1; then
        docker compose "$@"
    elif command -v docker-compose >/dev/null 2>&1; then
        docker-compose "$@"
    else
        return 127
    fi
}

start_mongo_docker() {
    command -v docker >/dev/null 2>&1 || return 1
    if ! docker info >/dev/null 2>&1; then
        echo "${C_RED}    O Docker está instalado, mas não respondeu.${C_RESET}" >&2
        echo "    - Se o serviço estiver parado:   sudo systemctl start docker" >&2
        echo "    - Se for falta de permissão:     sudo usermod -aG docker \$USER  (depois saia e entre na sessão)" >&2
        return 1
    fi
    if ! docker compose version >/dev/null 2>&1 && ! command -v docker-compose >/dev/null 2>&1; then
        echo "${C_RED}    Docker Compose não encontrado. Instale o plugin: sudo apt install docker-compose-plugin${C_RESET}" >&2
        return 1
    fi
    info "Subindo MongoDB via Docker Compose..."
    (cd "$BASE_DIR" && MONGO_PORT="$MONGO_PORT" compose_cmd up -d mongo) || return 1
    echo "docker" >"$RUN_DIR/mongo.mode"

    info "Aguardando o container do MongoDB ficar saudável..."
    local i status
    for ((i = 0; i < 60; i++)); do
        status="$(docker inspect --format '{{.State.Health.Status}}' gestao-espacos-mongo 2>/dev/null || echo unknown)"
        [ "$status" = "healthy" ] && return 0
        sleep 1
    done
    echo "${C_RED}    O container não ficou saudável em 60 s. Veja: docker logs gestao-espacos-mongo${C_RESET}" >&2
    return 1
}

start_mongo_local() {
    command -v mongod >/dev/null 2>&1 || return 1
    info "Iniciando mongod local (dados em ./mongo-data)..."
    mkdir -p "$BASE_DIR/mongo-data"
    nohup mongod --dbpath "$BASE_DIR/mongo-data" --port "$MONGO_PORT" --bind_ip 127.0.0.1 \
        >"$LOG_DIR/mongod.log" 2>&1 &
    echo $! >"$RUN_DIR/mongod.pid"
    echo "local" >"$RUN_DIR/mongo.mode"
    wait_for_port "$MONGO_PORT" 30 || {
        echo "${C_RED}    mongod não abriu a porta $MONGO_PORT em 30 s. Veja logs/mongod.log${C_RESET}" >&2
        return 1
    }
}

if port_open "$MONGO_PORT"; then
    ok "MongoDB já está ativo na porta $MONGO_PORT; usando a instância existente."
    rm -f "$RUN_DIR/mongo.mode"
else
    case "$MONGO_MODE" in
        docker) start_mongo_docker || fail "Não foi possível subir o MongoDB via Docker." ;;
        local) start_mongo_local || fail "Não foi possível iniciar o mongod local (está instalado e no PATH?)." ;;
        *)
            start_mongo_docker || start_mongo_local ||
                fail "MongoDB indisponível. Instale o Docker (recomendado) ou o MongoDB Community Server."
            ;;
    esac
    wait_for_port "$MONGO_PORT" 30 || fail "MongoDB não ficou pronto na porta $MONGO_PORT."
    ok "MongoDB pronto em $mongo_uri"
fi

# ---------------------------------------------------------------- dados de demonstração
info "Importando dados de demonstração (idempotente)..."
(cd "$API_DIR" && npm run --silent import-json) || fail "A importação falhou. Confira o MongoDB, api/.env e os dados JSON."

# ---------------------------------------------------------------- API e frontend
for port in 3001 3000; do
    if port_open "$port"; then
        fail "A porta $port já está em uso. Rode ./stop-all.sh ou encerre o processo (ex.: lsof -i :$port)."
    fi
done

start_bg() {
    # $1 = nome, $2 = diretório. Usa setsid (quando existe) para poder encerrar toda a árvore de processos.
    local name="$1" dir="$2"
    : >"$LOG_DIR/$name.log"
    if command -v setsid >/dev/null 2>&1; then
        (cd "$dir" && exec setsid npm run dev >>"$LOG_DIR/$name.log" 2>&1) &
    else
        (cd "$dir" && exec npm run dev >>"$LOG_DIR/$name.log" 2>&1) &
    fi
    echo $! >"$RUN_DIR/$name.pid"
}

info "Iniciando API e frontend em modo de desenvolvimento..."
start_bg api "$API_DIR"
wait_for_port 3001 60 || {
    tail -n 30 "$LOG_DIR/api.log" >&2 || true
    "$BASE_DIR/stop-all.sh" --keep-db >/dev/null 2>&1 || true
    fail "A API não subiu na porta 3001 (log acima, completo em logs/api.log)."
}
start_bg frontend "$FRONT_DIR"

echo ""
echo "${C_CYAN}============================================================${C_RESET}"
echo "  Frontend:  http://localhost:3000"
echo "  API REST:  http://localhost:3001"
echo "  Swagger:   http://localhost:3001/api-docs"
echo "  Logs:      logs/api.log e logs/frontend.log"
echo "  Login local: joao@email.com / 123456"
echo "${C_YELLOW}  Troque a senha antes de qualquer uso real.${C_RESET}"
echo "${C_CYAN}============================================================${C_RESET}"

if [ "$DETACH" = true ]; then
    echo "Rodando em segundo plano. Para parar: ./stop-all.sh"
    exit 0
fi

echo "Mostrando logs. Ctrl+C para parar API e frontend (o MongoDB continua; ./stop-all.sh para tudo)."
cleanup() {
    trap - INT TERM EXIT
    echo ""
    info "Encerrando API e frontend..."
    [ -n "${TAIL_PID:-}" ] && kill "$TAIL_PID" 2>/dev/null || true
    "$BASE_DIR/stop-all.sh" --keep-db || true
}
trap 'cleanup; exit 0' INT TERM
trap cleanup EXIT
tail -n +1 -F "$LOG_DIR/api.log" "$LOG_DIR/frontend.log" &
TAIL_PID=$!
# Sai se a API ou o frontend morrerem.
while kill -0 "$(cat "$RUN_DIR/api.pid")" 2>/dev/null && kill -0 "$(cat "$RUN_DIR/frontend.pid")" 2>/dev/null; do
    sleep 2
done
echo "${C_RED}A API ou o frontend encerrou. Veja os logs acima.${C_RESET}" >&2
exit 1
