// Restrict to standalone, resolved utility templates. Road entities can
// carry both connection components without being separate cables or pipes.
export function utilityTemplate(prefab, types) {
  if (!prefab || /\bMarker\b/i.test(prefab.name)) return null;
  if (prefab.type === 'PowerLinePrefab' && types.has('Game.Prefabs.PowerLineData')) {
    const match = /^(High|Low)-voltage (Line|Ground Cable)$/.exec(prefab.name);
    return match ? {
      kind: 'power', voltage: match[1].toLowerCase(), form: match[2] === 'Line' ? 'overhead' : 'cable',
    } : { kind: 'power' };
  }
  if (prefab.type === 'PipelinePrefab' && types.has('Game.Prefabs.PipelineData')) {
    if (/^Combined (Small|Large) Pipe$/.test(prefab.name)) return { kind: 'pipe', contents: 'combined' };
    const match = /^(?:Small|Large) (Water|Sewage) Pipe$/.exec(prefab.name);
    return match ? { kind: 'pipe', contents: match[1].toLowerCase() } : { kind: 'pipe' };
  }
  return null;
}

export function utilityEdge(template, types) {
  if (!template || types.has('Game.Common.Owner') || types.has('Game.Net.Marker') ||
    types.has('Game.Net.Road') || types.has('Game.Net.TrainTrack') || types.has('Game.Net.Waterway')) return null;
  const connection = template.kind === 'power' ? 'Game.Net.ElectricityConnection' : 'Game.Net.WaterPipeConnection';
  return types.has(connection) ? template : null;
}
