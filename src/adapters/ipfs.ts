/**
 * Token avatar + metadata on IPFS, same as flap: the image and a
 * metadata JSON are pinned on IPFS and only CIDs go on-chain
 * (imageURI = ipfs://<image CID>, metadataURI = ipfs://<metadata
 * CID>). Upload goes through flap's public upload API
 * (funcs.flap.sh/api/upload, no auth, CORS-open; verified
 * 2026-12-23: returns metadata CID, files load via the flap
 * gateway). Display resolves ipfs:// through public gateways,
 * flap's first since that is where the content is pinned.
 */
export const IPFS_GATEWAYS = [
  'https://flap.mypinata.cloud/ipfs/',
  'https://ipfs.io/ipfs/',
  'https://dweb.link/ipfs/',
];

/** ipfs://<cid>[/path] or bare CID -> gateway https URL; https passes through. */
export function ipfsToGateway(uri: string): string {
  const u = (uri || '').trim();
  if (!u) return '';
  if (/^https?:\/\//i.test(u)) return u;
  const cid = u.replace(/^ipfs:\/\//i, '').replace(/^ipfs\//i, '');
  if (/^(baf[a-z0-9]{20,}|Qm[1-9A-HJ-NP-Za-km-z]{44})(\/.*)?$/i.test(cid))
    return IPFS_GATEWAYS[0] + cid;
  return '';
}

export interface FlapUploadResult {
  metadataCid: string;
  imageCid: string;
}

/**
 * Upload image + metadata in one call; returns both CIDs. The
 * metadata JSON (flap format) references the image by its CID, so
 * the image CID is read back from the pinned metadata.
 */
export async function uploadAvatarToIpfs(
  blob: Blob,
  description: string,
  creator: string
): Promise<FlapUploadResult> {
  const form = new FormData();
  form.append(
    'operations',
    JSON.stringify({
      query:
        'mutation Create($file: Upload!, $meta: MetadataInput!) { create(file: $file, meta: $meta) }',
      variables: {
        file: null,
        meta: {
          description: description || '',
          website: null,
          twitter: null,
          telegram: null,
          github: null,
          youtube: null,
          debox: null,
          ave_community: null,
          buy: null,
          sell: null,
          creator: creator || '0x0000000000000000000000000000000000000000',
        },
      },
    })
  );
  form.append('map', JSON.stringify({ '0': ['variables.file'] }));
  const ext = blob.type === 'image/png' ? 'png' : 'jpg';
  form.append('0', new File([blob], `avatar.${ext}`, { type: blob.type }));
  const r = await fetch('https://funcs.flap.sh/api/upload', {
    method: 'POST',
    body: form,
  });
  const data = (await r.json().catch(() => ({}))) as {
    data?: { create?: string };
    errors?: unknown;
  };
  const metadataCid = data?.data?.create;
  if (!r.ok || !metadataCid) throw new Error(`ipfs upload ${r.status}`);
  let imageCid = '';
  for (const gw of IPFS_GATEWAYS) {
    try {
      const m = await fetch(gw + metadataCid);
      if (!m.ok) continue;
      const meta = (await m.json()) as { image?: string };
      if (meta.image) {
        imageCid = meta.image.replace(/^ipfs:\/\//i, '');
        break;
      }
    } catch {
      /* try next gateway */
    }
  }
  if (!imageCid) throw new Error('ipfs metadata readback failed');
  return { metadataCid, imageCid };
}
