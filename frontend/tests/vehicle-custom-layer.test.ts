// @vitest-environment jsdom
import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { disposeObject3D } from '@/lib/map/disposeThree';
import { VehicleCustomLayer } from '@/components/map/VehicleCustomLayer';
import { DEFAULT_VEHICLE_TUNING } from '@/lib/map/vehicleTransform';

const location = { longitude: 77.61, latitude: 12.93 };

function harness(loadModel: (url: string, signal: AbortSignal) => Promise<THREE.Object3D> = async () => new THREE.Group()) {
  const render = vi.fn();
  const reset = vi.fn();
  const dispose = vi.fn();
  const renderer = {
    autoClear: true,
    render,
    resetState: reset,
    dispose,
  };
  const rendererFactory = vi.fn(() => renderer);
  const repaint = vi.fn();
  const canvas = document.createElement('canvas');
  const map = { getCanvas: () => canvas, triggerRepaint: repaint };
  const gl = {} as WebGL2RenderingContext;
  return { render, reset, dispose, renderer, rendererFactory, repaint, canvas, map, gl, loadModel };
}

describe('VehicleCustomLayer', () => {
  it('uses MapLibre shared WebGL context without clearing its buffers', async () => {
    const h = harness();
    const layer = new VehicleCustomLayer({ location, heading: 20, tuning: DEFAULT_VEHICLE_TUNING, loadModel: h.loadModel, rendererFactory: h.rendererFactory });

    layer.onAdd(h.map as never, h.gl);
    await vi.waitFor(() => expect(layer.getStatus()).toBe('ready'));

    expect(layer.renderingMode).toBe('3d');
    expect(h.rendererFactory).toHaveBeenCalledWith({ canvas: h.canvas, context: h.gl, antialias: true });
    expect(h.renderer.autoClear).toBe(false);
    expect(h.repaint).toHaveBeenCalled();
  });

  it('updates the camera matrix and resets shared renderer state around a draw', async () => {
    const h = harness();
    const layer = new VehicleCustomLayer({ location, heading: 0, tuning: DEFAULT_VEHICLE_TUNING, loadModel: h.loadModel, rendererFactory: h.rendererFactory });
    layer.onAdd(h.map as never, h.gl);
    await vi.waitFor(() => expect(layer.getStatus()).toBe('ready'));

    layer.render(h.gl, {
      gl: h.gl,
      defaultProjectionData: { mainMatrix: new Float32Array([2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1]) },
    } as never);

    expect(h.reset).toHaveBeenCalledTimes(2);
    expect(h.render).toHaveBeenCalledTimes(1);
    const camera = h.render.mock.calls[0][1] as THREE.Camera;
    expect(camera.projectionMatrix.equals(new THREE.Matrix4())).toBe(false);
  });

  it('reports fallback when the GLB cannot load', async () => {
    const h = harness(async () => { throw new Error('broken GLB'); });
    const failed = vi.fn();
    const layer = new VehicleCustomLayer({ location, heading: null, tuning: DEFAULT_VEHICLE_TUNING, loadModel: h.loadModel, rendererFactory: h.rendererFactory, onFailure: failed });

    layer.onAdd(h.map as never, h.gl);
    await vi.waitFor(() => expect(layer.getStatus()).toBe('fallback'));

    expect(failed).toHaveBeenCalledWith(expect.any(Error));
  });

  it('disposes a model that finishes loading after layer removal', async () => {
    let resolve!: (model: THREE.Object3D) => void;
    const lateModel = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
    const geometryDispose = vi.spyOn(lateModel.geometry, 'dispose');
    const h = harness(() => new Promise<THREE.Object3D>(value => { resolve = value; }));
    const layer = new VehicleCustomLayer({ location, heading: 0, tuning: DEFAULT_VEHICLE_TUNING, loadModel: h.loadModel, rendererFactory: h.rendererFactory });
    layer.onAdd(h.map as never, h.gl);

    layer.onRemove();
    resolve(lateModel);
    await vi.waitFor(() => expect(geometryDispose).toHaveBeenCalled());

    expect(h.dispose).toHaveBeenCalled();
  });
});

describe('disposeObject3D', () => {
  it('disposes mesh geometry, materials and textures', () => {
    const texture = new THREE.Texture();
    const material = new THREE.MeshStandardMaterial({ map: texture });
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(), material);
    const geometryDispose = vi.spyOn(mesh.geometry, 'dispose');
    const materialDispose = vi.spyOn(material, 'dispose');
    const textureDispose = vi.spyOn(texture, 'dispose');

    disposeObject3D(mesh);

    expect(geometryDispose).toHaveBeenCalledOnce();
    expect(materialDispose).toHaveBeenCalledOnce();
    expect(textureDispose).toHaveBeenCalledOnce();
  });
});
