const getConfig = () => {
  const baseUrl = (process.env.ECOTRACK_API_URL || '').trim().replace(/\/+$/, '');
  const token = (process.env.ECOTRACK_API_TOKEN || '').trim();
  return { baseUrl, token };
};

const isEcotrackConfigured = () => {
  const { baseUrl, token } = getConfig();
  return Boolean(baseUrl && token && !token.startsWith('your_'));
};

let wilayasCache = null;
const communesCache = new Map();

const ecotrackRequest = async (path, options = {}) => {
  const { baseUrl, token } = getConfig();
  if (!baseUrl || !token) {
    const err = new Error('EcoTrack API credentials are not configured.');
    err.statusCode = 500;
    throw err;
  }

  const res = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {}),
    },
  });

  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }

  if (!res.ok) {
    let msg = data?.message || `EcoTrack error (${res.status})`;
    if (data?.errors && typeof data.errors === 'object') {
      const firstErrors = Object.values(data.errors).flat().filter(Boolean);
      if (firstErrors.length > 0) {
        msg = firstErrors.join(' | ');
      }
    }
    const err = new Error(msg);
    err.statusCode = res.status >= 400 && res.status < 500 ? 400 : 502;
    throw err;
  }

  return data;
};

const getWilayas = async () => {
  if (wilayasCache) return wilayasCache;
  const data = await ecotrackRequest('/api/v1/get/wilayas');
  if (Array.isArray(data)) {
    wilayasCache = data;
    return data;
  }
  return [];
};

const getCommunes = async (wilayaId) => {
  const id = Number(wilayaId);
  if (!Number.isInteger(id) || id < 1) return [];
  if (communesCache.has(id)) return communesCache.get(id);
  const data = await ecotrackRequest(`/api/v1/get/communes?wilaya_id=${id}`);
  const list = Array.isArray(data) ? data.filter((c) => c.is_active !== 0) : [];
  communesCache.set(id, list);
  return list;
};

const createOrder = async ({
  reference,
  nomClient,
  telephone,
  adresse,
  commune,
  codeWilaya,
  montant,
  produit,
  quantite,
  stopDesk = 0,
}) => {
  const payload = {
    reference: reference || undefined,
    nom_client: nomClient,
    telephone,
    adresse,
    commune,
    code_wilaya: Number(codeWilaya),
    montant: Number(montant),
    produit,
    quantite: Number(quantite) || 1,
    type: 1,
    stop_desk: stopDesk ? 1 : 0,
  };

  const data = await ecotrackRequest('/api/v1/create/order', {
    method: 'POST',
    body: JSON.stringify(payload),
  });

  if (data && data.success === false) {
    const err = new Error(data.message || 'EcoTrack rejected the order.');
    err.statusCode = 400;
    throw err;
  }

  const tracking =
    data?.tracking ||
    data?.tracking_id ||
    data?.data?.tracking ||
    data?.order?.tracking ||
    null;

  if (!tracking) {
    const err = new Error(data?.message || 'EcoTrack did not return a tracking ID.');
    err.statusCode = 502;
    throw err;
  }

  return { tracking, raw: data };
};

const deleteOrder = async (trackingId) => {
  if (!trackingId || !isEcotrackConfigured()) return null;
  try {
    return await ecotrackRequest(`/api/v1/delete/order?tracking=${encodeURIComponent(trackingId)}`, {
      method: 'DELETE',
    });
  } catch (err) {
    console.error('[EcoTrack] Failed to delete order:', trackingId, err.message);
    return null;
  }
};

const mapEcotrackStatusToLocal = (rawStatus = '', rawGlobalStatus = '') => {
  const s = `${rawStatus}`.toLowerCase().trim();
  const g = `${rawGlobalStatus}`.toLowerCase().trim();

  if (
    s.includes('livr') ||
    s.includes('encaisse') ||
    s.includes('encaissé') ||
    g.includes('livr')
  ) {
    return 'delivered';
  }

  if (
    s.includes('retour') ||
    s.includes('annul') ||
    s.includes('echec') ||
    s.includes('échec') ||
    g.includes('retour') ||
    g.includes('annul')
  ) {
    return 'cancelled';
  }

  if (s === 'prete_a_expedier' || s.includes('prete_a_expedier')) {
    return 'awaiting_delivery';
  }

  if (s || g) {
    return 'in_delivery';
  }

  return null;
};

const fetchOrderStatusesByTrackings = async (trackingIds = []) => {
  const result = {};
  if (!isEcotrackConfigured() || !Array.isArray(trackingIds) || trackingIds.length === 0) {
    return { statusMap: result, scannedComplete: false };
  }

  const wanted = new Set(trackingIds.filter(Boolean));
  if (wanted.size === 0) return { statusMap: result, scannedComplete: false };

  let scannedComplete = false;
  const maxPages = 20;
  for (let page = 1; page <= maxPages; page += 1) {
    const data = await ecotrackRequest(`/api/v1/get/orders?page=${page}`);
    const orders = Array.isArray(data?.data) ? data.data : [];
    if (orders.length === 0) {
      scannedComplete = true;
      break;
    }

    for (const order of orders) {
      if (order?.tracking && wanted.has(order.tracking)) {
        result[order.tracking] = {
          ecotrackStatus: order.status || order.global_status || null,
          globalStatus: order.global_status || null,
          localStatus: mapEcotrackStatusToLocal(order.status, order.global_status),
          livredAt: order.livred_at || null,
        };
        wanted.delete(order.tracking);
      }
    }

    if (wanted.size === 0) {
      break;
    }
    if (data?.last_page && page >= data.last_page) {
      scannedComplete = true;
      break;
    }
  }

  return { statusMap: result, scannedComplete };
};

module.exports = {
  isEcotrackConfigured,
  getWilayas,
  getCommunes,
  createOrder,
  deleteOrder,
  mapEcotrackStatusToLocal,
  fetchOrderStatusesByTrackings,
};
