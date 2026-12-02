#!/bin/sh
# Deploys the AI helper to AWS Lambda with a public function URL.
# Run by a person with their own AWS login, against an account they choose.
#
#   sh scripts/deploy-helper.sh                  # build, create or update
#   sh scripts/deploy-helper.sh --set-key        # also set the Anthropic key from
#                                                # ~/.config/dbj-finder/anthropic_key
#   sh scripts/deploy-helper.sh --build-only     # just build dist/helper.zip
#
# Uses the AWS profile in AWS_PROFILE (or the default) and region AWS_REGION
# (default us-east-1). Prompts: one "yes" to confirm the AWS account. It refuses
# the Run Payments organization's management account.
set -eu
cd "$(dirname "$0")/.."
NAME=dbj-finder-assist
ROLE=dbj-finder-assist-role
REGION=${AWS_REGION:-us-east-1}
MANAGEMENT_ACCOUNT=071799560564
KEY_FILE=${ANTHROPIC_KEY_FILE:-$HOME/.config/dbj-finder/anthropic_key}
SET_KEY=no; BUILD_ONLY=no
for a in "$@"; do case "$a" in --set-key) SET_KEY=yes;; --build-only) BUILD_ONLY=yes;; *) echo "Unknown option $a"; exit 2;; esac; done

# ---------- build ----------
echo "Building the helper package…"
rm -rf dist/helper && mkdir -p dist/helper/server dist/helper/public
cp server/core.mjs server/lambda.mjs server/package.json server/package-lock.json dist/helper/server/
cp public/assist.js public/engine.js public/rules.json dist/helper/public/
# The shared modules are ES modules; without this, Lambda's Node loads them as
# CommonJS and the function fails to start ("Named export ... not found").
printf '{"type":"module"}\n' > dist/helper/package.json
(cd dist/helper/server && npm ci --omit=dev --silent)
rm -f dist/helper.zip
(cd dist/helper && zip -qr ../helper.zip .)
echo "Built dist/helper.zip ($(du -h dist/helper.zip | cut -f1))"
[ "$BUILD_ONLY" = yes ] && exit 0

# ---------- account ----------
command -v aws >/dev/null || { echo "The AWS CLI is not installed."; exit 1; }
ACCOUNT=$(aws sts get-caller-identity --query Account --output text)
WHO=$(aws sts get-caller-identity --query Arn --output text)
if [ "$ACCOUNT" = "$MANAGEMENT_ACCOUNT" ]; then
  echo "This is the Run Payments organization's management account ($ACCOUNT). Choose another AWS profile (AWS_PROFILE=...). Stopping."
  exit 1
fi
printf "Deploy %s to AWS account %s in %s, as %s? Type yes: " "$NAME" "$ACCOUNT" "$REGION" "$WHO"
read -r OK
[ "$OK" = yes ] || { echo "Stopped."; exit 1; }

# ---------- role (logs only) ----------
if ! aws iam get-role --role-name "$ROLE" >/dev/null 2>&1; then
  echo "Creating role $ROLE…"
  aws iam create-role --role-name "$ROLE" --assume-role-policy-document \
    '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"lambda.amazonaws.com"},"Action":"sts:AssumeRole"}]}' >/dev/null
  aws iam attach-role-policy --role-name "$ROLE" --policy-arn arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole
  echo "Waiting for the role to be usable…"; sleep 12
fi
ROLE_ARN=$(aws iam get-role --role-name "$ROLE" --query Role.Arn --output text)

# ---------- function ----------
if aws lambda get-function --function-name "$NAME" --region "$REGION" >/dev/null 2>&1; then
  echo "Updating $NAME…"
  aws lambda update-function-code --function-name "$NAME" --zip-file fileb://dist/helper.zip --region "$REGION" >/dev/null
  aws lambda wait function-updated --function-name "$NAME" --region "$REGION"
else
  echo "Creating $NAME…"
  aws lambda create-function --function-name "$NAME" --runtime nodejs22.x --handler server/lambda.handler \
    --role "$ROLE_ARN" --zip-file fileb://dist/helper.zip --timeout 30 --memory-size 512 --region "$REGION" >/dev/null
  aws lambda wait function-active --function-name "$NAME" --region "$REGION"
fi

# ---------- the key (from the private file, never on the command line) ----------
if [ "$SET_KEY" = yes ]; then
  [ -s "$KEY_FILE" ] || { echo "No key file at $KEY_FILE."; exit 1; }
  TMP=$(mktemp); chmod 600 "$TMP"
  node -e 'const k=require("fs").readFileSync(process.argv[1],"utf8").trim();process.stdout.write(JSON.stringify({Variables:{ANTHROPIC_API_KEY:k}}))' "$KEY_FILE" > "$TMP"
  aws lambda update-function-configuration --function-name "$NAME" --environment "file://$TMP" --region "$REGION" >/dev/null
  rm -f "$TMP"
  aws lambda wait function-updated --function-name "$NAME" --region "$REGION"
  echo "Key set on $NAME (not printed)."
fi

# ---------- public URL (the helper itself checks the caller's page) ----------
URL=$(aws lambda get-function-url-config --function-name "$NAME" --region "$REGION" --query FunctionUrl --output text 2>/dev/null || true)
if [ -z "$URL" ] || [ "$URL" = None ]; then
  URL=$(aws lambda create-function-url-config --function-name "$NAME" --auth-type NONE --region "$REGION" --query FunctionUrl --output text)
  aws lambda add-permission --function-name "$NAME" --statement-id public-url --action lambda:InvokeFunctionUrl \
    --principal '*' --function-url-auth-type NONE --region "$REGION" >/dev/null
fi
# Since late 2025 a public URL also needs lambda:InvokeFunction. Scoped to the URL
# where this CLI knows how; otherwise unscoped, which is safe enough here because
# the helper refuses any call that does not come from the finder's own pages.
if ! aws lambda get-policy --function-name "$NAME" --region "$REGION" --query Policy --output text 2>/dev/null | grep -q '"public-invoke"'; then
  if aws lambda add-permission help 2>/dev/null | grep -q invoked-via-function-url; then
    aws lambda add-permission --function-name "$NAME" --statement-id public-invoke --action lambda:InvokeFunction \
      --principal '*' --invoked-via-function-url --region "$REGION" >/dev/null
  else
    echo "This AWS CLI is too old to scope InvokeFunction to the URL; granting it unscoped."
    aws lambda add-permission --function-name "$NAME" --statement-id public-invoke --action lambda:InvokeFunction \
      --principal '*' --region "$REGION" >/dev/null
  fi
fi

# ---------- a cost ceiling: at most 5 at once (skipped if the account cannot reserve) ----------
aws lambda put-function-concurrency --function-name "$NAME" --reserved-concurrent-executions 5 --region "$REGION" >/dev/null 2>&1 \
  && echo "Concurrency capped at 5." || echo "Could not cap concurrency on this account; the helper still limits each caller."

# ---------- check ----------
CODE=$(curl -s -o /dev/null -w '%{http_code}' -X OPTIONS -H 'Origin: https://joerunpayments.github.io' "${URL}suggest")
echo
echo "Helper URL: ${URL}suggest"
echo "Check (expect 204): $CODE"
[ "$SET_KEY" = yes ] || echo "Next: run again with --set-key, or set ANTHROPIC_API_KEY on $NAME in the Lambda console."
echo "Then tell Claude the helper URL above."
