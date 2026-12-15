#!/usr/bin/env bash
set -euo pipefail
umask 022
trap 'printf "Setup stopped at line %s. See the error above.\n" "$LINENO" >&2' ERR

source_dir=$(cd -- "$(dirname -- "$0")/.." && pwd)
app=/opt/gemini-qq
data=/var/lib/gemini-qq
account=gemini-qq
qq_version=3.2.34-53644
node_version=24.16.0
napcat_version=4.18.19

fail() { printf '%s\n' "$*" >&2; exit 1; }
[ "$(id -u)" -eq 0 ] || fail 'Run this installer from the VPS root terminal.'
configure_provider_keys() {
  local defaults=''
  if [ -f "$source_dir/.env.example" ]; then
    defaults=$(sed -nE '/^QQ_(SELF|OWNER)_ID=/ { s/\r$//; p; }' "$source_dir/.env.example")
  elif [ ! -s "$1" ]; then
    fail 'Missing settings and QQ account defaults. Run the installer from its prepared directory.'
  fi
  if [ "$source_dir" != "$app" ]; then
    install -m 0755 "$source_dir/native/configure-keys.sh" "$app/native/configure-keys.sh"
  fi
  runuser -u "$account" -- bash "$app/native/configure-keys.sh" "$1" "$defaults" "$app/node/bin/node" </dev/tty
}

case "$(dpkg --print-architecture)" in
  amd64)
    arch=amd64
    node_arch=x64
    qq_sha=436c65e1dd28422e128a21cbddb5fe4e2e6c079d7f27fec2541e014d38cc336e
    node_sha=d804845d34eddc21dc1092b519d643ef40b1f58ec5dec5c22b1f4bd8fabde6c9
    ;;
  arm64)
    arch=arm64
    node_arch=arm64
    qq_sha=181b895cb573548e396e54bb0548cca92ffdc1b1a4b018fa4551bb062385fdca
    node_sha=524659219d6a207a7400f2bde15d19ba060ffbe0d32a8643319ad67e3bb64c78
    ;;
  *) fail 'This bundle requires an AMD64 or ARM64 Linux VPS.' ;;
esac

install -d -m 0755 "$app"
exec 9>"$app/install.lock"
flock -n 9 || fail 'An installation is already in progress.'
if [ "${1-}" = --configure ]; then
  test -x "$app/node/bin/node" || fail 'Install Gemini QQ before configuring its provider keys.'
  configure_provider_keys "$data/settings.env"
  if [ -e "$data/service.lock" ] && ! flock -n "$data/service.lock" true; then
    if [ "$(cat /proc/1/comm)" = systemd ]; then
      systemctl restart gemini-qq.service
    elif ! pkill -TERM -u "$account" -f '^([^ ]*/)?node /opt/gemini-qq/scripts/supervisor\.mjs$'; then
      echo 'Settings are saved and will take effect at the next Gemini QQ service start.'
    fi
  fi
  exit 0
fi
if [ -e "$data/service.lock" ]; then
  flock -n "$data/service.lock" true || fail 'Gemini QQ is already running.'
fi

export DEBIAN_FRONTEND=noninteractive
if [ "${1-}" != --finish ]; then
[ -f "$source_dir/templates/qq-access-config.json" ] || fail 'Missing QQ configuration template.'
[ -d "$source_dir/patches/dsh-qq-access" ] || fail 'Missing QQ plugin files.'
rm -f -- "$app/.runtime-prepared"
if ! command -v curl >/dev/null; then
  apt-get update
  apt-get install -y --no-install-recommends curl ca-certificates
fi

echo 'Checking network access from the VPS...'
for url in https://github.com https://nodejs.org https://registry.npmjs.org https://ssl.ptlogin2.qq.com https://generativelanguage.googleapis.com/v1beta/models; do
  code=$(curl --proto '=https' -sS -o /dev/null -w '%{http_code}' --connect-timeout 6 --max-time 15 "$url") || fail "Cannot reach $url from this VPS."
  printf '%s %s\n' "$url" "$code"
done

downloads="$app/downloads"
install -d -m 0700 "$downloads"
download() {
  local url=$1 path=$2 digest=$3
  if ! printf '%s  %s\n' "$digest" "$path" | sha256sum --check --status; then
    curl --proto '=https' --proto-redir '=https' -fLSs --retry 2 --connect-timeout 10 --max-time 600 -o "$path.part" "$url"
    printf '%s  %s.part\n' "$digest" "$path" | sha256sum --check
    mv -f -- "$path.part" "$path"
  fi
}

echo 'Downloading verified Linux dependencies...'
node_archive="node-v$node_version-linux-$node_arch.tar.xz"
download "https://nodejs.org/dist/v$node_version/$node_archive" "$downloads/$node_archive" "$node_sha"
download "https://github.com/XingYunStar/NapCatQQ/releases/download/v$napcat_version/NapCat.Shell.zip" "$downloads/NapCat.Shell.zip" c5b7423d1d5b8c555d62cd9e4059b1908cc0986e7b5c85a0f450f4a8ed170acf
installed_qq=$(dpkg-query -W -f='${Version}' linuxqq 2>/dev/null || true)
if [ -n "$installed_qq" ] && [ "$installed_qq" != "$qq_version" ]; then
  fail 'A different Linux QQ version is already installed. See the deployment notes.'
fi
qq_package="$downloads/linuxqq.deb"
download "https://github.com/a1515333102/QQ-Releases/releases/download/9.9.36%2B3.2.34/QQ_3.2.34_260924_${arch}_01.deb" "$qq_package" "$qq_sha"

echo 'Installing Linux QQ and the headless runtime...'
apt-get update
runtime_packages=(ca-certificates libatomic1 libasound2t64 libgbm1 libnss3 libxss1 libxtst6 python3-venv unzip xz-utils xauth xvfb)
apt_options=(-y --no-install-recommends)
if grep -qx 'VERSION_CODENAME=noble' /etc/os-release && [ "$(cat /proc/1/comm)" != systemd ] && ! command -v systemctl >/dev/null; then
  runtime_packages+=(dbus-x11 systemd-standalone-sysusers systemd-standalone-tmpfiles systemd-)
  apt_options+=(--no-remove)
fi
apt-get install "${apt_options[@]}" "${runtime_packages[@]}" "$qq_package"
if ! getent passwd "$account" >/dev/null; then
  useradd --system --user-group --home-dir "$data" --shell /usr/sbin/nologin "$account"
fi
install -d -o "$account" -g "$account" -m 0700 "$data" "$data/napcat"
install -d -m 0755 "$app/node" "$app/napcat" "$app/dsh-profile"
tar -xJf "$downloads/$node_archive" -C "$app/node" --strip-components=1
unzip -q -o "$downloads/NapCat.Shell.zip" -d "$app/napcat"
cp -R -- "$source_dir/native" "$source_dir/scripts" "$source_dir/templates" "$app/"
install -m 0644 "$source_dir/.env.example" "$app/.env.example"
install -m 0644 "$app/templates/package.json" "$app/dsh-profile/package.json"
install -m 0644 "$app/templates/dsh-douyin-life.tgz" "$app/dsh-profile/dsh-douyin-life.tgz"

export PATH="$app/node/bin:$app/cli/bin:$PATH"
npm install --prefix "$app/cli" --global --omit=dev --no-audit --no-fund @deepseek-ai/dsh@0.2.2-rc.5
npm install --prefix "$app/dsh-profile" --omit=dev --no-audit --no-fund
node "$app/scripts/link-dsh-llm.mjs" "$app/cli/lib/node_modules/@deepseek-ai/dsh/lib/bin.js" "$app/dsh-profile"
cp -R -- "$source_dir/patches/." "$app/dsh-profile/node_modules/"
python3 -m venv "$app/venv"
"$app/venv/bin/python" -m pip install --disable-pip-version-check edge-tts pillow
"$app/venv/bin/python" -c 'import edge_tts, PIL'
bash "$app/native/install-douyin.sh" "$app" "$app/venv/bin/python"
test -x /opt/QQ/qq

node --input-type=module <<'JS'
import { readFileSync, writeFileSync } from 'node:fs';
const qqApp = '/opt/QQ/resources/app';
const manifest = `${qqApp}/package.json`;
const config = JSON.parse(readFileSync(manifest, 'utf8'));
writeFileSync(`${qqApp}/loadGeminiNapCat.js`, "import('file:///opt/gemini-qq/napcat/napcat.mjs');\n", { mode: 0o644 });
config.main = './loadGeminiNapCat.js';
writeFileSync(manifest, JSON.stringify(config, null, 2) + '\n');
JS
touch "$app/.runtime-prepared"
fi

export PATH="$app/node/bin:$app/cli/bin:$PATH"
if [ "${1-}" = --prepare-only ]; then
  exit 0
fi

test -f "$app/.runtime-prepared" || fail 'Run this installer with --prepare-only before --finish.'
test -s "$app/templates/qq-access-config.json" || fail 'Installed QQ configuration template is missing.'
test -s "$app/dsh-profile/node_modules/dsh-qq-access/index.mjs" || fail 'Installed QQ plugin is missing.'
test -x "$app/node/bin/node" || fail 'Installed Node.js is missing.'
settings="$data/settings.env"
configure_provider_keys "$settings"

install -d -o "$account" -g "$account" -m 0700 "$data/napcat/config"
if [ ! -e "$data/napcat/config/napcat.json" ]; then
  install -o "$account" -g "$account" -m 0600 "$app/napcat/config/napcat.json" "$data/napcat/config/napcat.json"
fi
log="$data/service.log"
touch "$log"
chmod 0600 "$log"
chown "$account:$account" "$log"

case "$(cat /proc/1/comm)" in
  systemd)
    cat >/etc/systemd/system/gemini-qq.service <<'UNIT'
[Unit]
Description=Gemini QQ assistant
After=network-online.target

[Service]
User=gemini-qq
Group=gemini-qq
WorkingDirectory=/var/lib/gemini-qq
UMask=0077
ExecStart=/usr/bin/flock -n -F /var/lib/gemini-qq/service.lock /bin/bash /opt/gemini-qq/native/start.sh
Restart=always
RestartSec=10s
StandardOutput=append:/var/lib/gemini-qq/service.log
StandardError=inherit

[Install]
WantedBy=multi-user.target
UNIT
    systemctl daemon-reload
    systemctl enable --now gemini-qq.service
    ;;
  *)
    setsid -f runuser -u "$account" -- flock -n -F "$data/service.lock" /bin/bash -c '
      while :; do
        /bin/bash /opt/gemini-qq/native/start.sh
        sleep 10
      done
    ' 9>&- </dev/null >>"$log" 2>&1
    echo 'VPS restart will require starting this background process again.'
    ;;
esac
echo "Launch requested. View the QR code and startup messages with: tail -f $log"
