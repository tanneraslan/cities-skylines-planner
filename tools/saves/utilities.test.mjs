import test from 'node:test';
import assert from 'node:assert/strict';
import { utilityTemplate, utilityEdge } from './utilities.mjs';

test('utility hints are conservative and require compatible prefab components', () => {
  const power = new Set(['Game.Prefabs.PowerLineData']);
  const pipe = new Set(['Game.Prefabs.PipelineData']);
  const cable = { type: 'PowerLinePrefab', name: 'Low-voltage Ground Cable' };
  assert.deepEqual(utilityTemplate(cable, power), { kind: 'power', voltage: 'low', form: 'cable' });
  assert.equal(utilityTemplate(cable, pipe), null);
  assert.deepEqual(utilityTemplate({ ...cable, name: 'Custom power corridor' }, power), { kind: 'power' });
  assert.equal(utilityTemplate({ ...cable, name: 'High-voltage Marker' }, power), null);
  assert.equal(utilityTemplate({ type: 'RoadPrefab', name: 'High-voltage Line' }, power), null);
  assert.deepEqual(utilityTemplate({ type: 'PipelinePrefab', name: 'Small Water Pipe' }, pipe),
    { kind: 'pipe', contents: 'water' });
  assert.deepEqual(utilityTemplate({ type: 'PipelinePrefab', name: 'Large Sewage Pipe' }, pipe),
    { kind: 'pipe', contents: 'sewage' });
  assert.deepEqual(utilityTemplate({ type: 'PipelinePrefab', name: 'Oil Pipe' }, pipe), { kind: 'pipe' });
});

test('roads, markers and owned subnets cannot become standalone utility edges', () => {
  const power = { kind: 'power' }, connection = 'Game.Net.ElectricityConnection';
  for (const tag of ['Game.Net.Road', 'Game.Net.TrainTrack', 'Game.Net.Marker', 'Game.Common.Owner']) {
    assert.equal(utilityEdge(power, new Set([connection, tag])), null);
  }
  assert.equal(utilityEdge(power, new Set(['Game.Net.WaterPipeConnection'])), null);
  assert.deepEqual(utilityEdge(power, new Set([connection])), power);
});
