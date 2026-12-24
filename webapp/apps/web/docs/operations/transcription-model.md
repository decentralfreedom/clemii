# Speech model hosting for the audio-to-text tool

The audio-to-text tool (`/audio-to-text`, `/de/audio-transkribieren`) downloads
its speech model once into the visitor's browser: NVIDIA Parakeet TDT 0.6B v3 in
istupakov's int8 ONNX conversion (CC BY 4.0), pinned to revision
`14bad591109f9512ad41f964d38c55b3c5d4a67e`, 660,024,212 bytes.

## Where it lives

- **Bucket:** a dedicated, public R2 bucket `clemii-models`.
- **Address:** the custom domain `https://models.clemii.com`.
- **Objects:** `parakeet-tdt-0.6b-v3-int8/14bad591109f/<file>.<nn>.bin`, in parts
  of 32 MiB:
  - the encoder in 19 parts;
  - the decoder and the vocabulary in one part each.
- **Manifest:** `shared/transcription.ts` holds the SHA-256 of every file and
  every part. The page checks each part before it uses or keeps it.
- **Immutability:** every name stays fixed with its content, because the
  revision is part of the key. A new model or revision gets new keys; old keys
  stay until no released page uses them.

## Why this setup

- **Not the website's server.** Cloudflare's CDN terms restrict serving a
  disproportionate share of large files that are not hosted on a Cloudflare
  paid service such as R2 ([Service-Specific Terms](https://www.cloudflare.com/service-specific-terms-application-services/),
  [Goodbye, section 2.8](https://blog.cloudflare.com/updated-tos/)). It would
  also tie the site to Hugging Face at runtime.
- **Its own bucket and hostname, not `hush` on `updates.clemii.com`:**
  - The CORS rule and the cache rules apply to the model alone.
  - The update counter's Worker routes on `updates.clemii.com` never see model
    traffic.
  - R2 usage can be read per bucket.
  - The release bucket keeps its single purpose, as
    [app updates](../../../../../macos/docs/operations/app-updates.md) asks.
- **Parts, not whole files.** Every part stays under Cloudflare's 512 MB
  per-file cache limit ([default cache behavior](https://developers.cloudflare.com/cache/concepts/default-cache-behavior/)).
  `.bin` is on the default cached list.

## Headers, and why the page accepts the bytes

The tool's pages and worker are cross-origin isolated:

- `Cross-Origin-Embedder-Policy: require-corp`, with the site's COOP;
- `connect-src 'self' https://models.clemii.com` on those paths only
  (`server/http/tool-headers.ts`).

The worker fetches each part in CORS mode without credentials. Under COEP a
cross-origin CORS response is accepted when it carries
`Access-Control-Allow-Origin` for the page. `Cross-Origin-Resource-Policy`
alone is not enough: it only covers no-cors requests, whose bodies a page
cannot read. `models.clemii.com` therefore sends:

- `Access-Control-Allow-Origin: https://clemii.com`:
  - from the bucket's CORS rule (GET and HEAD from `https://clemii.com`);
  - and again from a response header transform rule, because the edge cache
    keeps one copy per URL. A copy cached from a request without `Origin`
    would otherwise lack the header for every browser after it.
- `Cache-Control: public, max-age=31536000, immutable`, from the same transform
  rule. The `cf` upload cannot set object metadata.
- A cache rule keeps the parts at the edge for a year.

Locally, `scripts/models/serve-model-parts.ts` plays `models.clemii.com` on
another port with the same headers. AUDIO-005 transcribes through it, and
AUDIO-007 shows the page refusing parts without the CORS header.

## Set up and publish (owner)

Run from `webapp/apps/web`, logged in with `cf`. Nothing here touches the site's
server.

```sh
export CLOUDFLARE_ACCOUNT_ID=387428374dceb38775370c978247c61a
ZONE=e2595c29fd5de02b8e31f8ff708b89c0   # clemii.com

# 1. The bucket, public only through its custom domain.
cf r2 buckets create --name clemii-models --location-hint weur
cf r2 buckets cors update clemii-models \
  --rules '[{"allowed":{"origins":["https://clemii.com"],"methods":["GET","HEAD"]},"maxAgeSeconds":86400}]'
cf r2 buckets domains custom create clemii-models --domain models.clemii.com --zone-id "$ZONE" --min-tls 1.2 --enabled

# 2. Headers and edge caching for models.clemii.com. Both entry points did not exist on
#    2026-12-24; if `get` now returns rules, add these to them instead of replacing them.
cf rulesets account-rulesets phases get http_response_headers_transform --zone "$ZONE"
cf rulesets account-rulesets phases update http_response_headers_transform --zone "$ZONE" --body '{"rules":[{"description":"models.clemii.com: immutable caching and CORS for the speech model parts, also on cached responses","expression":"(http.host eq \"models.clemii.com\")","action":"rewrite","action_parameters":{"headers":{"Cache-Control":{"operation":"set","value":"public, max-age=31536000, immutable"},"Access-Control-Allow-Origin":{"operation":"set","value":"https://clemii.com"}}}}]}'
cf rulesets account-rulesets phases get http_request_cache_settings --zone "$ZONE"
cf rulesets account-rulesets phases update http_request_cache_settings --zone "$ZONE" --body '{"rules":[{"description":"models.clemii.com: keep the speech model parts at the edge","expression":"(http.host eq \"models.clemii.com\")","action":"set_cache_settings","action_parameters":{"cache":true,"edge_ttl":{"mode":"override_origin","default":31536000}}}]}'

# 3. Download the pinned files, check them, split them, check every part, upload.
bun scripts/models/publish-transcription-model.ts prepare ~/clemii-model-parts
bun scripts/models/publish-transcription-model.ts upload ~/clemii-model-parts --bucket clemii-models
cf r2 buckets objects list --bucket-name clemii-models   # 21 keys over two pages, with literal slashes

# 4. Check what browsers get, as the page asks for it.
bun scripts/models/publish-transcription-model.ts check https://models.clemii.com --site https://clemii.com
```

Every command above was run on 2026-12-24 to set up `clemii-models`; the keys
keep their literal slashes. `objects list` shows 20 keys per page. Before the
upload, the script checks every part against the manifest, and `check` fails
unless all 21 parts return 200 with the right hash, CORS header and cache
header.

The `--dry-run` output of the upload shows the slashes percent-encoded (`%2F`),
but the real upload sends them literally. Should a later `cf` version encode
them, delete those keys and upload the same files with the S3 API, as the
release scripts do. That route can also set the cache header as object metadata:

```sh
aws s3 sync ~/clemii-model-parts/ s3://clemii-models/ --endpoint-url "$CLEMII_R2_ENDPOINT" \
  --content-type application/octet-stream --cache-control 'public,max-age=31536000,immutable'
```

It needs a token scoped to `clemii-models` only, kept with the other publishing
credentials (never in Git or Coolify).

The site itself needs no change: `https://models.clemii.com` is the default model
origin (`CLEMII_MODEL_ORIGIN`, `shared/transcription.ts`).
