'use strict';

/**
 * Offline gazetteer of Philippine service locations.
 *
 * KARGADA geocodes through OpenStreetMap when the host has outbound network
 * access, and falls back to this table otherwise, so address search and
 * distance pricing keep working in every environment.
 */
const PLACES = [
  // --- Metro Manila ---
  { name: 'Manila', region: 'Metro Manila', lat: 14.5995, lng: 120.9842 },
  { name: 'Quezon City', region: 'Metro Manila', lat: 14.676, lng: 121.0437 },
  { name: 'Makati', region: 'Metro Manila', lat: 14.5547, lng: 121.0244 },
  { name: 'Taguig (BGC)', region: 'Metro Manila', lat: 14.5176, lng: 121.0509 },
  { name: 'Pasig', region: 'Metro Manila', lat: 14.5764, lng: 121.0851 },
  { name: 'Mandaluyong', region: 'Metro Manila', lat: 14.5794, lng: 121.0359 },
  { name: 'San Juan', region: 'Metro Manila', lat: 14.6019, lng: 121.0355 },
  { name: 'Marikina', region: 'Metro Manila', lat: 14.6507, lng: 121.1029 },
  { name: 'Pasay', region: 'Metro Manila', lat: 14.5378, lng: 120.9896 },
  { name: 'Parañaque', region: 'Metro Manila', lat: 14.4793, lng: 121.0198 },
  { name: 'Las Piñas', region: 'Metro Manila', lat: 14.4499, lng: 120.9833 },
  { name: 'Muntinlupa', region: 'Metro Manila', lat: 14.408, lng: 121.0417 },
  { name: 'Caloocan', region: 'Metro Manila', lat: 14.6507, lng: 120.9676 },
  { name: 'Malabon', region: 'Metro Manila', lat: 14.6681, lng: 120.9567 },
  { name: 'Navotas', region: 'Metro Manila', lat: 14.6667, lng: 120.9417 },
  { name: 'Valenzuela', region: 'Metro Manila', lat: 14.7011, lng: 120.9831 },
  { name: 'Pateros', region: 'Metro Manila', lat: 14.5443, lng: 121.0699 },

  // --- Bulacan ---
  { name: 'Guiguinto', region: 'Bulacan', lat: 14.8333, lng: 120.8833 },
  { name: 'Malolos', region: 'Bulacan', lat: 14.8433, lng: 120.8114 },
  { name: 'Meycauayan', region: 'Bulacan', lat: 14.7369, lng: 120.9608 },
  { name: 'Marilao', region: 'Bulacan', lat: 14.7583, lng: 120.9478 },
  { name: 'Bocaue', region: 'Bulacan', lat: 14.7986, lng: 120.9269 },
  { name: 'Balagtas', region: 'Bulacan', lat: 14.8167, lng: 120.9083 },
  { name: 'Plaridel', region: 'Bulacan', lat: 14.8869, lng: 120.8572 },
  { name: 'Baliwag', region: 'Bulacan', lat: 14.9542, lng: 120.8969 },
  { name: 'San Jose del Monte', region: 'Bulacan', lat: 14.8139, lng: 121.0453 },
  { name: 'Santa Maria', region: 'Bulacan', lat: 14.8203, lng: 120.9611 },
  { name: 'Pandi', region: 'Bulacan', lat: 14.8667, lng: 120.9500 },
  { name: 'Norzagaray', region: 'Bulacan', lat: 14.9114, lng: 121.0475 },
  { name: 'San Rafael', region: 'Bulacan', lat: 14.9519, lng: 120.9686 },
  { name: 'San Ildefonso', region: 'Bulacan', lat: 15.0789, lng: 120.9411 },
  { name: 'San Miguel', region: 'Bulacan', lat: 15.1444, lng: 120.9756 },
  { name: 'Hagonoy', region: 'Bulacan', lat: 14.8333, lng: 120.7333 },
  { name: 'Calumpit', region: 'Bulacan', lat: 14.9167, lng: 120.7667 },

  // --- Nueva Ecija ---
  { name: 'Cabiao', region: 'Nueva Ecija', lat: 15.2497, lng: 120.8486 },
  { name: 'San Isidro', region: 'Nueva Ecija', lat: 15.2833, lng: 120.8500 },
  { name: 'Gapan City', region: 'Nueva Ecija', lat: 15.3072, lng: 120.9467 },
  { name: 'Cabanatuan City', region: 'Nueva Ecija', lat: 15.4869, lng: 120.9675 },
  { name: 'San Leonardo', region: 'Nueva Ecija', lat: 15.3667, lng: 120.9333 },
  { name: 'Santa Rosa', region: 'Nueva Ecija', lat: 15.4269, lng: 120.9400 },
  { name: 'Jaen', region: 'Nueva Ecija', lat: 15.3333, lng: 120.9167 },
  { name: 'Zaragoza', region: 'Nueva Ecija', lat: 15.4500, lng: 120.7833 },
  { name: 'Palayan City', region: 'Nueva Ecija', lat: 15.5411, lng: 121.0847 },
  { name: 'San Jose City', region: 'Nueva Ecija', lat: 15.7906, lng: 120.9908 },
  { name: 'Guimba', region: 'Nueva Ecija', lat: 15.6589, lng: 120.7700 },

  // --- Pampanga / Tarlac / Zambales / Bataan ---
  { name: 'San Fernando', region: 'Pampanga', lat: 15.0349, lng: 120.6898 },
  { name: 'Angeles City', region: 'Pampanga', lat: 15.1455, lng: 120.5876 },
  { name: 'Mabalacat City', region: 'Pampanga', lat: 15.2219, lng: 120.5714 },
  { name: 'Clark Freeport', region: 'Pampanga', lat: 15.1861, lng: 120.5425 },
  { name: 'Apalit', region: 'Pampanga', lat: 14.9500, lng: 120.7583 },
  { name: 'Guagua', region: 'Pampanga', lat: 14.9667, lng: 120.6333 },
  { name: 'Lubao', region: 'Pampanga', lat: 14.9417, lng: 120.5986 },
  { name: 'Porac', region: 'Pampanga', lat: 15.0722, lng: 120.5417 },
  { name: 'Tarlac City', region: 'Tarlac', lat: 15.4886, lng: 120.5981 },
  { name: 'Concepcion', region: 'Tarlac', lat: 15.3242, lng: 120.6556 },
  { name: 'Capas', region: 'Tarlac', lat: 15.3331, lng: 120.5892 },
  { name: 'Olongapo City', region: 'Zambales', lat: 14.8292, lng: 120.2828 },
  { name: 'Subic Bay Freeport', region: 'Zambales', lat: 14.7944, lng: 120.2744 },
  { name: 'Iba', region: 'Zambales', lat: 15.3267, lng: 119.9783 },
  { name: 'Balanga City', region: 'Bataan', lat: 14.6761, lng: 120.5361 },
  { name: 'Dinalupihan', region: 'Bataan', lat: 14.8783, lng: 120.4642 },
  { name: 'Hermosa', region: 'Bataan', lat: 14.8333, lng: 120.5000 },
  { name: 'Mariveles', region: 'Bataan', lat: 14.4333, lng: 120.4833 },

  // --- Rizal / Laguna / Cavite / Batangas / Quezon ---
  { name: 'Antipolo', region: 'Rizal', lat: 14.5878, lng: 121.1760 },
  { name: 'Cainta', region: 'Rizal', lat: 14.5786, lng: 121.1222 },
  { name: 'Taytay', region: 'Rizal', lat: 14.5692, lng: 121.1328 },
  { name: 'Rodriguez (Montalban)', region: 'Rizal', lat: 14.7281, lng: 121.1447 },
  { name: 'San Mateo', region: 'Rizal', lat: 14.6969, lng: 121.1181 },
  { name: 'Binangonan', region: 'Rizal', lat: 14.4628, lng: 121.1919 },
  { name: 'Santa Rosa', region: 'Laguna', lat: 14.3122, lng: 121.1114 },
  { name: 'Calamba', region: 'Laguna', lat: 14.2118, lng: 121.1653 },
  { name: 'Biñan', region: 'Laguna', lat: 14.3425, lng: 121.0803 },
  { name: 'San Pedro', region: 'Laguna', lat: 14.3583, lng: 121.0472 },
  { name: 'Cabuyao', region: 'Laguna', lat: 14.2472, lng: 121.1361 },
  { name: 'Los Baños', region: 'Laguna', lat: 14.1667, lng: 121.2167 },
  { name: 'San Pablo City', region: 'Laguna', lat: 14.0683, lng: 121.3256 },
  { name: 'Bacoor', region: 'Cavite', lat: 14.4590, lng: 120.9360 },
  { name: 'Imus', region: 'Cavite', lat: 14.4297, lng: 120.9367 },
  { name: 'Dasmariñas', region: 'Cavite', lat: 14.3294, lng: 120.9367 },
  { name: 'General Trias', region: 'Cavite', lat: 14.3869, lng: 120.8817 },
  { name: 'Tagaytay', region: 'Cavite', lat: 14.1153, lng: 120.9621 },
  { name: 'Trece Martires', region: 'Cavite', lat: 14.2817, lng: 120.8683 },
  { name: 'Batangas City', region: 'Batangas', lat: 13.7565, lng: 121.0583 },
  { name: 'Lipa City', region: 'Batangas', lat: 13.9411, lng: 121.1622 },
  { name: 'Tanauan', region: 'Batangas', lat: 14.0864, lng: 121.1497 },
  { name: 'Lucena City', region: 'Quezon', lat: 13.9314, lng: 121.6170 },
  { name: 'Sariaya', region: 'Quezon', lat: 13.9639, lng: 121.5261 },

  // --- Northern Luzon ---
  { name: 'Baguio City', region: 'Benguet', lat: 16.4023, lng: 120.5960 },
  { name: 'La Trinidad', region: 'Benguet', lat: 16.4553, lng: 120.5878 },
  { name: 'Dagupan City', region: 'Pangasinan', lat: 16.0433, lng: 120.3339 },
  { name: 'Urdaneta City', region: 'Pangasinan', lat: 15.9761, lng: 120.5711 },
  { name: 'Alaminos City', region: 'Pangasinan', lat: 16.1558, lng: 119.9800 },
  { name: 'San Fernando City', region: 'La Union', lat: 16.6159, lng: 120.3166 },
  { name: 'Vigan City', region: 'Ilocos Sur', lat: 17.5747, lng: 120.3869 },
  { name: 'Laoag City', region: 'Ilocos Norte', lat: 18.1978, lng: 120.5936 },
  { name: 'Tuguegarao City', region: 'Cagayan', lat: 17.6132, lng: 121.7270 },
  { name: 'Ilagan City', region: 'Isabela', lat: 17.1489, lng: 121.8890 },
  { name: 'Santiago City', region: 'Isabela', lat: 16.6869, lng: 121.5481 },
  { name: 'Cauayan City', region: 'Isabela', lat: 16.9347, lng: 121.7700 },

  // --- Bicol ---
  { name: 'Naga City', region: 'Camarines Sur', lat: 13.6218, lng: 123.1948 },
  { name: 'Legazpi City', region: 'Albay', lat: 13.1391, lng: 123.7438 },
  { name: 'Daet', region: 'Camarines Norte', lat: 14.1122, lng: 122.9550 },
  { name: 'Sorsogon City', region: 'Sorsogon', lat: 12.9742, lng: 124.0053 },

  // --- Visayas ---
  { name: 'Cebu City', region: 'Cebu', lat: 10.3157, lng: 123.8854 },
  { name: 'Mandaue City', region: 'Cebu', lat: 10.3236, lng: 123.9223 },
  { name: 'Lapu-Lapu City', region: 'Cebu', lat: 10.3103, lng: 123.9494 },
  { name: 'Talisay City', region: 'Cebu', lat: 10.2447, lng: 123.8494 },
  { name: 'Iloilo City', region: 'Iloilo', lat: 10.7202, lng: 122.5621 },
  { name: 'Bacolod City', region: 'Negros Occidental', lat: 10.6407, lng: 122.9689 },
  { name: 'Dumaguete City', region: 'Negros Oriental', lat: 9.3077, lng: 123.3054 },
  { name: 'Tacloban City', region: 'Leyte', lat: 11.2444, lng: 125.0039 },
  { name: 'Ormoc City', region: 'Leyte', lat: 11.0064, lng: 124.6075 },
  { name: 'Tagbilaran City', region: 'Bohol', lat: 9.6475, lng: 123.8556 },
  { name: 'Roxas City', region: 'Capiz', lat: 11.5853, lng: 122.7511 },
  { name: 'Kalibo', region: 'Aklan', lat: 11.7086, lng: 122.3653 },

  // --- Mindanao ---
  { name: 'Davao City', region: 'Davao del Sur', lat: 7.1907, lng: 125.4553 },
  { name: 'Cagayan de Oro City', region: 'Misamis Oriental', lat: 8.4542, lng: 124.6319 },
  { name: 'General Santos City', region: 'South Cotabato', lat: 6.1164, lng: 125.1716 },
  { name: 'Zamboanga City', region: 'Zamboanga del Sur', lat: 6.9214, lng: 122.0790 },
  { name: 'Iligan City', region: 'Lanao del Norte', lat: 8.2280, lng: 124.2452 },
  { name: 'Butuan City', region: 'Agusan del Norte', lat: 8.9475, lng: 125.5406 },
  { name: 'Koronadal City', region: 'South Cotabato', lat: 6.5031, lng: 124.8469 },
  { name: 'Cotabato City', region: 'Maguindanao', lat: 7.2236, lng: 124.2464 },
  { name: 'Tagum City', region: 'Davao del Norte', lat: 7.4478, lng: 125.8078 },
  { name: 'Valencia City', region: 'Bukidnon', lat: 7.9064, lng: 125.0944 },
  { name: 'Pagadian City', region: 'Zamboanga del Sur', lat: 7.8257, lng: 123.4370 },
  { name: 'Surigao City', region: 'Surigao del Norte', lat: 9.7894, lng: 125.4947 },
  { name: 'Dipolog City', region: 'Zamboanga del Norte', lat: 8.5890, lng: 123.3414 }
];

function normalise(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Rank the gazetteer against a free-text query.
 */
function searchPlaces(query, limit = 6) {
  const q = normalise(query);
  if (q.length < 2) return [];
  const tokens = q.split(' ').filter(Boolean);

  return PLACES.map((p) => {
    const hay = normalise(`${p.name} ${p.region}`);
    let score = 0;
    if (hay.startsWith(q)) score += 100;
    if (hay.includes(q)) score += 50;
    for (const t of tokens) {
      if (hay.includes(t)) score += 10;
      if (normalise(p.name).startsWith(t)) score += 15;
    }
    return { place: p, score };
  })
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score || a.place.name.length - b.place.name.length)
    .slice(0, limit)
    .map((r) => ({
      label: `${r.place.name}, ${r.place.region}, Philippines`,
      name: r.place.name,
      region: r.place.region,
      lat: r.place.lat,
      lng: r.place.lng,
      source: 'kargada'
    }));
}

module.exports = { PLACES, searchPlaces };
