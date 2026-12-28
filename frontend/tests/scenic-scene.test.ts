import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createScenicScene, disposeScenicScene, seededRandom } from '@/lib/map/scenicScene';

describe('cinematic artwork geometry',()=>{
  it('uses repeatable procedural generation',()=>{
    const a=seededRandom(71),b=seededRandom(71);
    expect(Array.from({length:10},a)).toEqual(Array.from({length:10},b));
  });
  it.each(['language','landmarks','arrival'] as const)('builds and disposes the %s diorama',variant=>{
    const result=createScenicScene(variant);
    const trees=result.scene.getObjectByName('tree-canopies') as THREE.InstancedMesh;
    expect(trees).toBeInstanceOf(THREE.InstancedMesh);
    expect(trees.count).toBe(38);
    expect(trees.castShadow).toBe(true);
    expect(trees.material).toBeInstanceOf(THREE.MeshStandardMaterial);
    expect(result.scene.getObjectByName('illustrative-lake')).toBeInstanceOf(THREE.Mesh);
    expect(result.waterMaterial.uniforms.time.value).toBe(0);
    expect(result.sun.castShadow).toBe(true);
    expect(result.particles).toBeInstanceOf(THREE.Points);
    disposeScenicScene(result.scene);
  });
});
