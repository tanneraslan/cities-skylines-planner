import { check } from './archive.mjs';
import { attachRoutePaths } from './routepaths.mjs';

// Only a TransportStop carrying one of these tags is a transit/transport stop.
// Mailboxes, bicycle parking and work markers also carry the generic component.
const stopTags = ['BusStop', 'TramStop', 'TrainStop', 'SubwayStop', 'ShipStop',
  'FerryStop', 'AirplaneStop', 'TaxiStand'];
const serviceTags = {
  health: ['Hospital'],
  fire: ['FireStation'],
  police: ['PoliceStation', 'Prison'],
  education: ['School'],
  deathcare: ['DeathcareFacility'],
  mail: ['PostFacility'],
  administration: ['AdminBuilding', 'WelfareOffice', 'EmergencyShelter'],
  cargo: ['CargoTransportStation'],
  transit: ['PublicTransportStation', 'TransportStation', 'TransportDepot'],
  park: ['Park'],
  utilities: ['ElectricityProducer', 'WaterPumpingStation', 'SewageOutlet', 'GarbageFacility',
    'Transformer', 'Battery', 'TelecomFacility', 'MaintenanceDepot'],
  parking: ['ParkingFacility', 'CarParkingFacility', 'BicycleParkingFacility'],
};
const tags = [...new Set([...Object.values(serviceTags).flat(), 'ResidentialProperty',
  'CommercialProperty', 'IndustrialProperty', 'OfficeProperty', 'StorageProperty', 'Signature',
  'ServiceUpgrade', 'Abandoned'])];
const getRef = (b, i) => b.readUInt32LE(i * 4);
const vector = (b, start, n) => Array.from({ length: n }, (_, k) => b.readFloatLE(start + k * 4));
const valid = p => p.every((v, i) => Number.isFinite(v) && Math.abs(v) <= (i === 1 ? 8192 : 65536));

function lots(archetypes, columns) {
  const sizes = new Map();
  for (const ar of archetypes) {
    if (!ar.count || !ar.types.has('Game.Prefabs.BuildingData') || !ar.types.has('Game.Prefabs.PrefabData')) continue;
    const buf = columns(ar)('Game.Prefabs.BuildingData', 12);
    for (let i = 0; i < ar.count; i++) {
      const pair = [buf.readInt32LE(i * 12), buf.readInt32LE(i * 12 + 4)];
      if (pair.every(n => n > 0 && n <= 1024)) sizes.set(ar.base + i, pair);
    }
  }
  return sizes;
}

function classification(ar) {
  const building = ar.types.has('Game.Buildings.Building');
  const outside = ar.types.has('Game.Objects.OutsideConnection');
  const stop = ar.types.has('Game.Routes.TransportStop');
  if (!building && !stop) return null;
  const route = stop ? stopTags.filter(key => ar.types.has('Game.Routes.' + key)) : [];
  if (!building && !route.length) return null;
  const kind = outside ? 'connection' : building ? 'building' : 'stop';
  // Outside connections can carry Hospital, PoliceStation, School etc. simultaneously.
  const flags = kind === 'building' ? tags.filter(key => ar.types.has('Game.Buildings.' + key)) : route;
  if (outside) flags.push('OutsideConnection');
  if (ar.types.has('Game.Common.Owner')) flags.push('Owner');
  const service = kind === 'building'
    ? Object.keys(serviceTags).find(k => serviceTags[k].some(tag => flags.includes(tag))) ?? null
    : 'transit';
  return { kind, flags, service };
}

export function placesOf(archetypes, columns, lookup, districtIds = new Set()) {
  const sizes = lots(archetypes, columns);
  const places = [], stopIndex = new Map();
  for (const ar of archetypes) {
    if (!ar.count || !ar.types.has('Game.Objects.Transform')) continue;
    const metadata = classification(ar);
    if (!metadata) continue;
    check(places.length + ar.count <= 500000, 'Too many mapped locations');
    const get = columns(ar);
    const transforms = get('Game.Objects.Transform', 28);
    const refs = get('Game.Prefabs.PrefabRef', 4, 4);
    const assignments = metadata.kind === 'building' && districtIds.size &&
      ar.types.has('Game.Areas.CurrentDistrict') && get('Game.Areas.CurrentDistrict', 4);
    for (let i = 0; i < ar.count; i++) {
      const pos = vector(transforms, i * 28, 3);
      const rotation = vector(transforms, i * 28 + 12, 4);
      check(valid(pos) && Math.abs(Math.hypot(...rotation) - 1) <= 0.01, 'Invalid mapped transform');
      const ref = getRef(refs, i), prefab = lookup.get(ref);
      const district = assignments && 'district-' + getRef(assignments, i);
      if (metadata.kind !== 'building') stopIndex.set(ar.base + i, places.length);
      places.push({
        ...metadata, pos, rotation, prefab: prefab?.name ?? null, prefabType: prefab?.type ?? null,
        originGroup: prefab?.originGroup ?? null,
        lot: metadata.kind === 'building' ? sizes.get(ref) ?? null : null,
        ...(district && districtIds.has(district) ? { district } : {}),
      });
    }
  }
  return { places, stopIndex };
}

// Display hints from the internal prefab name. Preserve the original for unrecognized modes.
function mode(prefab) {
  const cargo = /\b(cargo|freight)\b/i.test(prefab);
  const modes = [
    ['bus', /\bbus\b/i], ['metro', /\b(subway|metro)\b/i], ['tram', /\btram\b/i],
    ['train', /\btrain\b/i], ['ferry', /\bferry\b/i], ['ship', /\bship\b/i],
    ['air', /\b(airplane|aircraft|air)\b/i],
  ];
  return { cargo, type: modes.find(([, match]) => match.test(prefab))?.[0] ?? (cargo ? 'freight' : 'other') };
}

export function linesOf(archetypes, columns, lookup, { places, stopIndex }) {
  const byEntity = new Map();
  for (const ar of archetypes) {
    if (!ar.count || !ar.types.has('Game.Routes.TransportLine')) continue;
    check(byEntity.size + ar.count <= 50000, 'Too many transport lines');
    const get = columns(ar);
    const refs = get('Game.Prefabs.PrefabRef', 4, 4);
    const numbers = get('Game.Routes.RouteNumber', 4);
    const color = get('Game.Routes.Color', 4);
    for (let i = 0; i < ar.count; i++) {
      const prefab = lookup.get(getRef(refs, i))?.name ?? null;
      byEntity.set(ar.base + i, {
        id: 'line-' + (ar.base + i), prefab, ...mode(prefab), number: getRef(numbers, i),
        color: '#' + color.subarray(i * 4, i * 4 + 3).toString('hex').toUpperCase(), waypoints: [],
      });
    }
  }
  let count = 0;
  for (const ar of archetypes) {
    if (!ar.count || !ar.types.has('Game.Routes.Waypoint') || !ar.types.has('Game.Common.Owner')) continue;
    count += ar.count;
    check(count <= 500000, 'Too many waypoints');
    const get = columns(ar);
    const owners = get('Game.Common.Owner', 4), order = get('Game.Routes.Waypoint', 4);
    const coords = get('Game.Routes.Position', 12);
    const connected = ar.types.has('Game.Routes.Connected') && get('Game.Routes.Connected', 4);
    for (let i = 0; i < ar.count; i++) {
      const line = byEntity.get(getRef(owners, i));
      if (!line) continue;
      const pos = vector(coords, i * 12, 3);
      check(valid(pos), 'Invalid waypoint');
      const index = connected ? stopIndex.get(getRef(connected, i)) : undefined;
      const point = places[index]?.pos;
      const same = point && Math.hypot(...point.map((v, k) => v - pos[k])) <= 0.1;
      line.waypoints.push({ order: getRef(order, i), pos, place: same ? index : null });
    }
  }
  for (const line of byEntity.values()) {
    line.waypoints.sort((a, b) => a.order - b.order);
    check(line.waypoints.every((item, i) => item.order === i), 'Non-contiguous transport waypoints');
    line.waypoints = line.waypoints.map(({ pos, place }) => ({ pos, place }));
  }
  attachRoutePaths(byEntity, archetypes, columns);
  return [...byEntity.values()];
}

// Observed dynamic buffer. Nine pairs of scores follow a count for each road.
// Keep both values unscaled. Slot semantics can vary with the game version.
export function serviceCoverage(ar, parts) {
  const info = ar.columns.get('Game.Net.ServiceCoverage');
  if (!info || info.flags !== 4) return null;
  const bytes = parts[info.index];
  if (bytes?.length !== ar.count * 76) return null;
  const values = [];
  for (let i = 0; i < ar.count; i++) {
    const start = i * 76;
    if (bytes.readUInt32LE(start) !== 9) return null;
    const pairs = Array.from({ length: 9 }, (_, j) => vector(bytes, start + 4 + j * 8, 2));
    if (pairs.some(pair => !pair.every(Number.isFinite))) return null;
    values.push(pairs);
  }
  return values;
}
