// Images hébergées sur Cloudinary : on demande une version redimensionnée et compressée
// (au lieu de la photo d'origine de plusieurs Mo). Les autres adresses restent inchangées.
export function optimizeImage(url, width = 800) {
  if (typeof url !== 'string') return url;
  const m = url.match(/^(https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\/)(v\d+\/.+)$/);
  return m ? `${m[1]}f_auto,q_auto,c_limit,w_${width}/${m[2]}` : url;
}
