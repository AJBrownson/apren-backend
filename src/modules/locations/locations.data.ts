/**
 * Nigerian states and their major cities (PHASES.md Phase 2). The seed is
 * idempotent: adding a city here and re-running `npm run db:seed:locations` only
 * inserts rows that are missing, and never rewrites an existing location id.
 */
export interface LocationSeedRow {
  readonly state: string;
  readonly city: string;
}

const STATES_AND_CITIES: Readonly<Record<string, readonly string[]>> = {
  Abia: ['Aba', 'Arochukwu', 'Isuikwuato', 'Ohafia', 'Umuahia'],
  Adamawa: ['Ganye', 'Jimeta', 'Mubi', 'Numan', 'Yola'],
  'Akwa Ibom': ['Abak', 'Eket', 'Ikot Ekpene', 'Oron', 'Uyo'],
  Anambra: ['Awka', 'Ekwulobia', 'Ihiala', 'Nnewi', 'Onitsha'],
  Bauchi: ['Azare', 'Bauchi', 'Jama\u2019are', 'Misau', 'Ningi'],
  Bayelsa: ['Brass', 'Nembe', 'Ogbia', 'Sagbama', 'Yenagoa'],
  Benue: ['Gboko', 'Katsina-Ala', 'Makurdi', 'Otukpo', 'Vandeikya'],
  Borno: ['Bama', 'Biu', 'Dikwa', 'Maiduguri', 'Monguno'],
  'Cross River': ['Calabar', 'Ikom', 'Obudu', 'Ogoja', 'Ugep'],
  Delta: ['Agbor', 'Asaba', 'Sapele', 'Ughelli', 'Warri'],
  Ebonyi: ['Abakaliki', 'Afikpo', 'Ezza', 'Ikwo', 'Onueke'],
  Edo: ['Auchi', 'Benin City', 'Ekpoma', 'Igarra', 'Uromi'],
  Ekiti: ['Ado-Ekiti', 'Ijero-Ekiti', 'Ikere-Ekiti', 'Ikole-Ekiti', 'Omuo-Ekiti'],
  Enugu: ['Awgu', 'Enugu', 'Nsukka', 'Oji River', 'Udi'],
  'Federal Capital Territory': ['Abaji', 'Abuja', 'Bwari', 'Gwagwalada', 'Kuje'],
  Gombe: ['Bajoga', 'Billiri', 'Gombe', 'Kaltungo', 'Nafada'],
  Imo: ['Mbaise', 'Oguta', 'Okigwe', 'Orlu', 'Owerri'],
  Jigawa: ['Birnin Kudu', 'Dutse', 'Gumel', 'Hadejia', 'Kazaure'],
  Kaduna: ['Kachia', 'Kaduna', 'Kafanchan', 'Saminaka', 'Zaria'],
  Kano: ['Bichi', 'Gwarzo', 'Kano', 'Rano', 'Wudil'],
  Katsina: ['Daura', 'Dutsin-Ma', 'Funtua', 'Katsina', 'Malumfashi'],
  Kebbi: ['Argungu', 'Birnin Kebbi', 'Jega', 'Yauri', 'Zuru'],
  Kogi: ['Anyigba', 'Idah', 'Kabba', 'Lokoja', 'Okene'],
  Kwara: ['Erin-Ile', 'Ilorin', 'Offa', 'Omu-Aran', 'Patigi'],
  Lagos: ['Badagry', 'Epe', 'Ikeja', 'Ikorodu', 'Lagos Island', 'Lekki'],
  Nasarawa: ['Akwanga', 'Karu', 'Keffi', 'Lafia', 'Nasarawa'],
  Niger: ['Bida', 'Kontagora', 'Lapai', 'Minna', 'Suleja'],
  Ogun: ['Abeokuta', 'Ilaro', 'Ijebu-Ode', 'Ota', 'Sagamu'],
  Ondo: ['Akure', 'Ikare', 'Okitipupa', 'Ondo City', 'Owo'],
  Osun: ['Ede', 'Ile-Ife', 'Ilesa', 'Iwo', 'Osogbo'],
  Oyo: ['Ibadan', 'Iseyin', 'Ogbomoso', 'Oyo', 'Saki'],
  Plateau: ['Barkin Ladi', 'Bukuru', 'Jos', 'Pankshin', 'Shendam'],
  Rivers: ['Bonny', 'Bori', 'Eleme', 'Okrika', 'Port Harcourt'],
  Sokoto: ['Gwadabawa', 'Ilela', 'Sokoto', 'Tambuwal', 'Wurno'],
  Taraba: ['Bali', 'Jalingo', 'Serti', 'Takum', 'Wukari'],
  Yobe: ['Damaturu', 'Gashua', 'Geidam', 'Nguru', 'Potiskum'],
  Zamfara: ['Anka', 'Gusau', 'Kaura Namoda', 'Talata Mafara', 'Zurmi'],
};

export const LOCATION_SEED: readonly LocationSeedRow[] = Object.entries(STATES_AND_CITIES).flatMap(
  ([state, cities]) => cities.map((city) => ({ state, city })),
);

export const NIGERIAN_STATES: readonly string[] = Object.keys(STATES_AND_CITIES);
