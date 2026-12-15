#!/usr/bin/env bash
set -euo pipefail
set +x
umask 077

settings=$1
qq_defaults=${2-}
node_bin=${3:-/opt/gemini-qq/node/bin/node}

if ! test -t 0; then
  echo 'Reconnect to the VPS terminal before configuring API keys.' >&2
  exit 1
fi
exec 7>"$(dirname -- "$settings")/.configure-keys.lock"
flock -n 7 || { echo 'A credential prompt is already active.' >&2; exit 1; }

saved_value() {
  if [ -s "$settings" ]; then
    sed -n "s/^$1=//p" "$settings" | tail -n 1 | tr -d '\r'
  fi
}

read_key() {
  local -n dest=$1
  local label=$2 optional=$3 answer hint
  if [ -n "$dest" ]; then hint='Enter keeps the saved key.'
  elif [ "$optional" = skip ]; then hint='Paste your key for image generation, or type skip for other options.'
  elif [ "$optional" = yes ]; then hint='Enter skips this provider.'
  else hint='A key is required.'
  fi
  while :; do
    printf '%s API key. %s Input is hidden.\n' "$label" "$hint" >&2
    IFS= read -rs answer || { printf '\nTerminal input closed.\n' >&2; exit 1; }
    printf '\n' >&2
    if [ "$optional" = skip ] && [ "$answer" = skip ]; then dest=''; return; fi
    if [ -z "$answer" ] && { [ -n "$dest" ] || [ "$optional" = yes ]; }; then return; fi
    if [[ "$answer" =~ ^[A-Za-z0-9_.-]+$ ]]; then dest=$answer; return; fi
    echo 'Empty or unexpected input. Copy only the key value and try again.' >&2
  done
}

gemini=$(saved_value GEMINI_API_KEY)
while :; do
  read_key gemini 'Gemini (chat)' no
  check=0
  printf '%s' "$gemini" | "$node_bin" --input-type=module -e '
    import { readFileSync } from "node:fs";
    try {
      const response = await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=1", {
        headers: { "x-goog-api-key": readFileSync(0, "utf8") },
        redirect: "error", signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) {
        console.error("Google returned HTTP " + response.status + ".");
        process.exitCode = [400, 401, 403].includes(response.status) ? 2 : 1;
      }
    } catch { console.error("Cannot reach Google from this VPS."); process.exitCode = 1; }
  ' || check=$?
  case "$check" in
    0) break ;;
    2) echo 'Check the Gemini key, project permissions and region. Enter a replacement or press Ctrl+C.' >&2
       gemini='' ;;
    *) exit 1 ;;
  esac
done

openai_image=$(saved_value OPENAI_IMAGE_API_KEY)
openai_base=$(saved_value OPENAI_IMAGE_BASE_URL)
openai_model=$(saved_value OPENAI_IMAGE_MODEL)
provider_defaults="$(dirname -- "$0")/image-provider-defaults.env"
if [ -s "$provider_defaults" ]; then
  openai_base=${openai_base:-$(sed -n 's/^OPENAI_IMAGE_BASE_URL=//p' "$provider_defaults")}
  openai_model=${openai_model:-$(sed -n 's/^OPENAI_IMAGE_MODEL=//p' "$provider_defaults")}
fi
minimax=$(saved_value MINIMAX_API_KEY)
region=$(saved_value MINIMAX_API_REGION)
silicon=$(saved_value SILICONFLOW_API_KEY)
read_key openai_image 'GPT image generation' skip
if [ -n "$openai_image" ]; then
  while :; do
    printf 'Enter the GPT image provider HTTPS Base URL. Enter uses %s.\n' "${openai_base:-no saved address}" >&2
    IFS= read -rs answer || { printf '\nTerminal input closed.\n' >&2; exit 1; }
    printf '\n' >&2
    if checked_base=$(printf '%s' "${answer:-$openai_base}" | "$node_bin" --input-type=module -e '
      import { readFileSync } from "node:fs";
      import { parseImageBaseUrl } from "/opt/gemini-qq/dsh-profile/node_modules/dsh-qq-access/lib/openai-image.mjs";
      try { console.log(parseImageBaseUrl(readFileSync(0, "utf8").trim())); } catch { process.exitCode = 1; }
    '); then
      openai_base=$checked_base
      break
    fi
    echo 'Enter the HTTPS Base URL provided by the issuing platform.' >&2
  done
  openai_model=${openai_model:-gpt-image-1}
  while :; do
    printf 'Enter the GPT image model name. Enter uses %s.\n' "$openai_model" >&2
    IFS= read -rs answer || { printf '\nTerminal input closed.\n' >&2; exit 1; }
    printf '\n' >&2
    if [[ "${answer:-$openai_model}" =~ ^[A-Za-z0-9._:/-]{1,120}$ ]]; then
      openai_model=${answer:-$openai_model}
      break
    fi
    echo 'Enter the model name provided by the issuing platform.' >&2
  done
  read_key silicon 'SiliconFlow backup (used when GPT image balance is insufficient)' yes
else
  read_key minimax 'MiniMax Open Platform (QQ image generation)' skip
  if [ -n "$minimax" ]; then
    case "$region" in cn|intl) ;; *) region=cn ;; esac
    while :; do
      printf 'MiniMax platform region: cn for minimaxi.com, intl for minimax.io. Enter uses %s.\n' "$region" >&2
      IFS= read -rs answer || { printf '\nTerminal input closed.\n' >&2; exit 1; }
      printf '\n' >&2
      case "${answer:-$region}" in
        cn|intl) region=${answer:-$region}; break ;;
        *) echo 'Enter cn or intl.' >&2 ;;
      esac
    done
  else
    read_key silicon 'SiliconFlow (optional image generation)' yes
  fi
fi

tmp=$(mktemp "${settings}.XXXXXX")
trap 'rm -f -- "$tmp"' EXIT
if [ -s "$settings" ]; then
  sed -E '/^(GEMINI_API_KEY|OPENAI_IMAGE_API_KEY|OPENAI_IMAGE_BASE_URL|OPENAI_IMAGE_MODEL|MINIMAX_API_KEY|MINIMAX_API_REGION|SILICONFLOW_API_KEY)=/d' "$settings" >"$tmp"
else
  printf '%s\n' "$qq_defaults" | sed -nE '/^QQ_(SELF|OWNER)_ID=/p' >"$tmp"
fi
printf '\nGEMINI_API_KEY=%s\nMINIMAX_API_KEY=%s\nMINIMAX_API_REGION=%s\nSILICONFLOW_API_KEY=%s\n' \
  "$gemini" "$minimax" "${region:-cn}" "$silicon" >>"$tmp"
printf 'OPENAI_IMAGE_API_KEY=%s\nOPENAI_IMAGE_BASE_URL=%s\nOPENAI_IMAGE_MODEL=%s\n' \
  "$openai_image" "$openai_base" "$openai_model" >>"$tmp"
mv -- "$tmp" "$settings"
echo 'Gemini key verified. Provider settings saved.'
if [ -n "$openai_image" ]; then
  echo "GPT image generation selected ($openai_model). Its key will be checked on the first image request."
  if [ -n "$silicon" ]; then echo 'SiliconFlow backup is configured for insufficient GPT image balance.'; fi
elif [ -n "$minimax" ]; then
  echo "MiniMax image generation selected ($region). Its key will be checked on the first image request."
fi
