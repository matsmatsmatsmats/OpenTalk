import {Grid3x3, RotateCcw, RotateCw, Box} from 'lucide-react';
import {useEffect, useRef, useState} from 'react';
import * as THREE from 'three';
import {OrbitControls} from 'three/examples/jsm/controls/OrbitControls.js';
import {RoomEnvironment} from 'three/examples/jsm/environments/RoomEnvironment.js';
import {ThreeMFLoader} from 'three/examples/jsm/loaders/3MFLoader.js';
import {AMFLoader} from 'three/examples/jsm/loaders/AMFLoader.js';
import {BVHLoader} from 'three/examples/jsm/loaders/BVHLoader.js';
import {ColladaLoader} from 'three/examples/jsm/loaders/ColladaLoader.js';
import {FBXLoader} from 'three/examples/jsm/loaders/FBXLoader.js';
import {GCodeLoader} from 'three/examples/jsm/loaders/GCodeLoader.js';
import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js';
import {KMZLoader} from 'three/examples/jsm/loaders/KMZLoader.js';
import {LWOLoader} from 'three/examples/jsm/loaders/LWOLoader.js';
import {MD2Loader} from 'three/examples/jsm/loaders/MD2Loader.js';
import {OBJLoader} from 'three/examples/jsm/loaders/OBJLoader.js';
import {PCDLoader} from 'three/examples/jsm/loaders/PCDLoader.js';
import {PDBLoader} from 'three/examples/jsm/loaders/PDBLoader.js';
import {PLYLoader} from 'three/examples/jsm/loaders/PLYLoader.js';
import {STLLoader} from 'three/examples/jsm/loaders/STLLoader.js';
import {TDSLoader} from 'three/examples/jsm/loaders/TDSLoader.js';
import {USDLoader} from 'three/examples/jsm/loaders/USDLoader.js';
import {buildMesh, VOXLoader} from 'three/examples/jsm/loaders/VOXLoader.js';
import {VRMLLoader} from 'three/examples/jsm/loaders/VRMLLoader.js';
import {VTKLoader} from 'three/examples/jsm/loaders/VTKLoader.js';
import {XYZLoader} from 'three/examples/jsm/loaders/XYZLoader.js';
import {getFileExtension} from '../../utils/fileTypes.ts';
import {tr, useLanguage} from '../../i18n/index.tsx';

interface Model3DViewerProps {
  url: string;
  fileName: string;
}

interface ModelStats {
  meshes: number;
  vertices: number;
}

function detectSoftwareGl(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) {
      return true;
    }
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

async function loadObjectByExtension(url: string, ext: string): Promise<{
  root: THREE.Object3D;
  clips: THREE.AnimationClip[];
}> {
  const defaultMaterial = new THREE.MeshStandardMaterial({
    color: 0xd4d4d8,
    roughness: 0.42,
    metalness: 0.18,
    side: THREE.DoubleSide,
  });

  switch (ext) {
    case '.glb':
    case '.gltf': {
      const loader = new GLTFLoader();
      const gltf = await loader.loadAsync(url);
      return {root: gltf.scene, clips: gltf.animations ?? []};
    }
    case '.obj': {
      const loader = new OBJLoader();
      const obj = await loader.loadAsync(url);
      return {root: obj, clips: []};
    }
    case '.stl': {
      const loader = new STLLoader();
      const geometry = await loader.loadAsync(url);
      geometry.computeVertexNormals();
      const hasColors = Boolean(geometry.attributes.color);
      const mat = hasColors
        ? new THREE.MeshStandardMaterial({
            vertexColors: true,
            roughness: 0.45,
            metalness: 0.12,
            side: THREE.DoubleSide,
          })
        : defaultMaterial;
      return {root: new THREE.Mesh(geometry, mat), clips: []};
    }
    case '.ply': {
      const loader = new PLYLoader();
      const geometry = await loader.loadAsync(url);
      geometry.computeVertexNormals();
      const hasFaces = Boolean(geometry.index) || geometry.attributes.position.count > 0;
      if (geometry.index || !geometry.attributes.color) {
        const mat = new THREE.MeshStandardMaterial({
          vertexColors: Boolean(geometry.attributes.color),
          color: geometry.attributes.color ? 0xffffff : 0xd4d4d8,
          roughness: 0.45,
          metalness: 0.12,
          side: THREE.DoubleSide,
        });
        return {root: new THREE.Mesh(geometry, mat), clips: []};
      }
      if (hasFaces && geometry.attributes.normal) {
        const mat = new THREE.MeshStandardMaterial({
          vertexColors: true,
          roughness: 0.5,
          side: THREE.DoubleSide,
        });
        return {root: new THREE.Mesh(geometry, mat), clips: []};
      }
      const pointsMat = new THREE.PointsMaterial({
        size: 0.02,
        vertexColors: Boolean(geometry.attributes.color),
      });
      return {root: new THREE.Points(geometry, pointsMat), clips: []};
    }
    case '.fbx': {
      const loader = new FBXLoader();
      const obj = await loader.loadAsync(url);
      return {root: obj, clips: obj.animations ?? []};
    }
    case '.3mf': {
      const loader = new ThreeMFLoader();
      const obj = await loader.loadAsync(url);
      return {root: obj, clips: []};
    }
    case '.dae': {
      const loader = new ColladaLoader();
      const collada = await loader.loadAsync(url);
      if (!collada) {
        throw new Error(tr('Kon Collada (.dae) model niet laden.', 'Could not load Collada (.dae) model.'));
      }
      return {root: collada.scene, clips: []};
    }
    case '.3ds': {
      const loader = new TDSLoader();
      const obj = await loader.loadAsync(url);
      return {root: obj, clips: []};
    }
    case '.amf': {
      const loader = new AMFLoader();
      const obj = await loader.loadAsync(url);
      return {root: obj, clips: []};
    }
    case '.gcode':
    case '.gco':
    case '.g': {
      const loader = new GCodeLoader();
      const obj = await loader.loadAsync(url);
      return {root: obj, clips: []};
    }
    case '.xyz': {
      const loader = new XYZLoader();
      const geometry = await loader.loadAsync(url);
      geometry.center();
      const mat = new THREE.PointsMaterial({
        size: 0.025,
        vertexColors: Boolean(geometry.attributes.color),
        color: geometry.attributes.color ? 0xffffff : 0xe4e4e7,
      });
      return {root: new THREE.Points(geometry, mat), clips: []};
    }
    case '.pcd': {
      const loader = new PCDLoader();
      const points = await loader.loadAsync(url);
      return {root: points, clips: []};
    }
    case '.wrl':
    case '.vrml': {
      const loader = new VRMLLoader();
      const sceneObj = await loader.loadAsync(url);
      return {root: sceneObj, clips: []};
    }
    case '.vtk':
    case '.vtp': {
      const loader = new VTKLoader();
      const geometry = await loader.loadAsync(url);
      geometry.computeVertexNormals();
      return {root: new THREE.Mesh(geometry, defaultMaterial), clips: []};
    }
    case '.vox': {
      const loader = new VOXLoader();
      const result = await loader.loadAsync(url);
      const group = new THREE.Group();
      for (const chunk of result.chunks) {
        group.add(buildMesh(chunk));
      }
      return {root: group, clips: []};
    }
    case '.pdb': {
      const loader = new PDBLoader();
      const pdb = await loader.loadAsync(url);
      const group = new THREE.Group();
      const atomMat = new THREE.PointsMaterial({
        size: 0.35,
        vertexColors: Boolean(pdb.geometryAtoms.attributes.color),
      });
      group.add(new THREE.Points(pdb.geometryAtoms, atomMat));
      const bondMat = new THREE.LineBasicMaterial({color: 0xa1a1aa});
      group.add(new THREE.LineSegments(pdb.geometryBonds, bondMat));
      return {root: group, clips: []};
    }
    case '.bvh': {
      const loader = new BVHLoader();
      const result = await loader.loadAsync(url);
      const group = new THREE.Group();
      const boneGroup = result.skeleton.bones[0];
      if (boneGroup) {
        group.add(boneGroup);
      }
      group.add(new THREE.SkeletonHelper(group));
      return {root: group, clips: result.clip ? [result.clip] : []};
    }
    case '.md2': {
      const loader = new MD2Loader();
      const geometry = await loader.loadAsync(url);
      return {root: new THREE.Mesh(geometry, defaultMaterial), clips: []};
    }
    case '.lwo': {
      const loader = new LWOLoader();
      const res = await loader.loadAsync(url);
      const group = new THREE.Group();
      for (const mesh of res.meshes) {
        group.add(mesh);
      }
      return {root: group, clips: []};
    }
    case '.kmz': {
      const loader = new KMZLoader();
      const kmz = await loader.loadAsync(url);
      return {root: kmz.scene, clips: []};
    }
    case '.usdz':
    case '.usda':
    case '.usdc': {
      const loader = new USDLoader();
      const obj = await loader.loadAsync(url);
      return {root: obj, clips: []};
    }
    default:
      throw new Error(
        tr(
          `3D-formaat (${ext || 'onbekend'}) wordt niet ondersteund door de viewer.`,
          `3D format (${ext || 'unknown'}) is not supported by the viewer.`,
        ),
      );
  }
}

export function Model3DViewer({url, fileName}: Model3DViewerProps) {
  const {t, locale} = useLanguage();
  const mountRef = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [wireframe, setWireframe] = useState(false);
  const [autoRotate, setAutoRotate] = useState(true);
  const [showGrid, setShowGrid] = useState(true);
  const [stats, setStats] = useState<ModelStats>({meshes: 0, vertices: 0});
  const [resetCounter, setResetCounter] = useState(0);

  const wireframeRef = useRef(wireframe);
  const autoRotateRef = useRef(autoRotate);
  const showGridRef = useRef(showGrid);
  const loadedRootRef = useRef<THREE.Object3D | null>(null);
  const gridRef = useRef<THREE.GridHelper | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const requestRenderRef = useRef<() => void>(() => {});

  wireframeRef.current = wireframe;
  autoRotateRef.current = autoRotate;
  showGridRef.current = showGrid;

  useEffect(() => {
    const root = loadedRootRef.current;
    if (root) {
      root.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) {
          const mat = (child as THREE.Mesh).material;
          if (Array.isArray(mat)) {
            mat.forEach((m) => {
              if ('wireframe' in m) {
                (m as THREE.MeshStandardMaterial).wireframe = wireframe;
              }
            });
          } else if (mat && 'wireframe' in mat) {
            (mat as THREE.MeshStandardMaterial).wireframe = wireframe;
          }
        }
      });
    }
    requestRenderRef.current();
  }, [wireframe]);

  useEffect(() => {
    if (gridRef.current) {
      gridRef.current.visible = showGrid;
    }
    requestRenderRef.current();
  }, [showGrid]);

  useEffect(() => {
    if (controlsRef.current) {
      controlsRef.current.autoRotate = autoRotate;
    }
    requestRenderRef.current();
  }, [autoRotate]);

  useEffect(() => {
    if (resetCounter === 0 || !cameraRef.current || !controlsRef.current) {
      return;
    }
    cameraRef.current.position.set(2.4, 1.8, 2.8);
    controlsRef.current.target.set(0, 0, 0);
    controlsRef.current.update();
    requestRenderRef.current();
  }, [resetCounter]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) {
      return;
    }

    let disposed = false;
    let frameId = 0;
    const isSoftwareGl = detectSoftwareGl();

    const width = Math.max(container.clientWidth, 300);
    const height = Math.max(container.clientHeight, 300);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x09090b);

    const camera = new THREE.PerspectiveCamera(45, width / height, 0.05, 500);
    camera.position.set(2.4, 1.8, 2.8);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.setSize(width, height);
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTexture = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTexture;
    pmremGenerator.dispose();

    const hemiLight = new THREE.HemisphereLight(0xe4e4e7, 0x27272a, 0.9);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff7ed, 1.6);
    keyLight.position.set(5, 8, 5);
    keyLight.castShadow = !isSoftwareGl;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0xd4d4d8, 0.7);
    rimLight.position.set(-5, 3, -5);
    scene.add(rimLight);

    const grid = new THREE.GridHelper(6, 16, 0x3f3f46, 0x18181b);
    grid.position.y = -1;
    grid.visible = showGridRef.current;
    scene.add(grid);
    gridRef.current = grid;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.07;
    controls.autoRotate = !isSoftwareGl && autoRotateRef.current;
    controls.autoRotateSpeed = 1.6;
    controls.minDistance = 0.3;
    controls.maxDistance = 30;
    controlsRef.current = controls;

    let mixer: THREE.AnimationMixer | null = null;
    const clock = new THREE.Clock();

    let renderBusy = false;
    let renderDirty = false;

    const afterDraw = (cb: () => void) => {
      try {
        const gl = renderer.getContext() as WebGL2RenderingContext;
        if (!gl.fenceSync) {
          frameId = window.setTimeout(cb, 80);
          return;
        }
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          if (disposed) {
            if (sync) gl.deleteSync(sync);
            return;
          }
          const st = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
          if (st === gl.UNSIGNALED) {
            frameId = window.setTimeout(poll, 5);
          } else {
            if (sync) gl.deleteSync(sync);
            frameId = window.setTimeout(cb, 80);
          }
        };
        frameId = window.setTimeout(poll, 5);
      } catch {
        frameId = window.setTimeout(cb, 80);
      }
    };

    const requestRender = () => {
      if (disposed) {
        return;
      }
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame(() => {
        if (disposed) {
          return;
        }
        renderDirty = false;
        controls.update();
        renderer.render(scene, camera);
        const done = () => {
          renderBusy = false;
          if (!disposed && (renderDirty || autoRotateRef.current || mixer)) {
            if (autoRotateRef.current && !isSoftwareGl) {
              requestRender();
            } else if (renderDirty) {
              requestRender();
            }
          }
        };
        if (isSoftwareGl) {
          afterDraw(done);
        } else {
          done();
        }
      });
    };
    requestRenderRef.current = requestRender;

    let animLoopId = 0;
    const animateLoop = () => {
      if (disposed) {
        return;
      }
      const delta = clock.getDelta();
      if (mixer) {
        mixer.update(delta);
      }
      if (autoRotateRef.current || mixer) {
        controls.update();
        renderer.render(scene, camera);
      }
      if (isSoftwareGl) {
        afterDraw(() => {
          animLoopId = requestAnimationFrame(animateLoop);
        });
      } else {
        animLoopId = requestAnimationFrame(animateLoop);
      }
    };

    const onControlChange = () => {
      if (!autoRotateRef.current && !mixer) {
        requestRender();
      }
    };
    controls.addEventListener('change', onControlChange);

    const handleResize = () => {
      if (!container || disposed) {
        return;
      }
      const w = Math.max(container.clientWidth, 200);
      const h = Math.max(container.clientHeight, 200);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      requestRender();
    };
    window.addEventListener('resize', handleResize);

    const ext = getFileExtension(fileName || url);
    setStatus('loading');
    setErrorMsg('');

    loadObjectByExtension(url, ext)
      .then(({root, clips}) => {
        if (disposed) {
          return;
        }
        loadedRootRef.current = root;

        let meshCount = 0;
        let vertexCount = 0;
        root.traverse((child) => {
          if ((child as THREE.Mesh).isMesh) {
            meshCount += 1;
            const mesh = child as THREE.Mesh;
            mesh.castShadow = !isSoftwareGl;
            mesh.receiveShadow = !isSoftwareGl;
            const pos = mesh.geometry?.attributes?.position;
            if (pos) {
              vertexCount += pos.count;
            }
            if (wireframeRef.current) {
              const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
              for (const m of mats) {
                if (m && 'wireframe' in m) {
                  (m as THREE.MeshStandardMaterial).wireframe = true;
                }
              }
            }
          } else if ((child as THREE.Points).isPoints) {
            const pts = child as THREE.Points;
            const pos = pts.geometry?.attributes?.position;
            if (pos) {
              vertexCount += pos.count;
            }
          }
        });

        // Normalize model center and scale into a 2-unit bounding sphere
        const box = new THREE.Box3().setFromObject(root);
        if (!box.isEmpty()) {
          const size = box.getSize(new THREE.Vector3());
          const center = box.getCenter(new THREE.Vector3());
          const maxDim = Math.max(size.x, size.y, size.z) || 1;
          const scaleFactor = 2.0 / maxDim;
          root.scale.multiplyScalar(scaleFactor);
          root.position.sub(center.multiplyScalar(scaleFactor));
          const updatedBox = new THREE.Box3().setFromObject(root);
          grid.position.y = updatedBox.min.y - 0.02;
        }

        scene.add(root);
        setStats({meshes: meshCount, vertices: vertexCount});
        setStatus('ready');

        if (clips.length > 0) {
          mixer = new THREE.AnimationMixer(root);
          for (const clip of clips) {
            mixer.clipAction(clip).play();
          }
        }

        requestRender();
        if (!isSoftwareGl) {
          animLoopId = requestAnimationFrame(animateLoop);
        }
      })
      .catch((err) => {
        if (disposed) {
          return;
        }
        setErrorMsg(
          err instanceof Error
            ? err.message
            : tr('Kon het 3D-model niet inladen.', 'Could not load the 3D model.'),
        );
        setStatus('error');
      });

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      cancelAnimationFrame(animLoopId);
      clearTimeout(frameId);
      window.removeEventListener('resize', handleResize);
      controls.removeEventListener('change', onControlChange);
      controls.dispose();
      envTexture.dispose();

      scene.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh || (obj as THREE.Points).isPoints || (obj as THREE.Line).isLine) {
          const renderable = obj as THREE.Mesh;
          renderable.geometry?.dispose();
          const mats = Array.isArray(renderable.material) ? renderable.material : [renderable.material];
          for (const mat of mats) {
            if (mat) {
              mat.dispose();
            }
          }
        }
      });

      renderer.dispose();
    };
  }, [url, fileName]);

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className="relative w-full max-w-5xl h-[76vh] rounded-2xl border border-neutral-800 bg-neutral-950 overflow-hidden flex flex-col"
    >
      <div ref={mountRef} className="flex-1 w-full h-full cursor-grab active:cursor-grabbing" />

      {status === 'loading' && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-neutral-950/90 pointer-events-none gap-2">
          <Box className="w-7 h-7 text-neutral-400 animate-spin" />
          <span className="text-xs text-neutral-400">{t('3D-model laden...', 'Loading 3D model...')}</span>
        </div>
      )}

      {status === 'error' && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-neutral-950 p-6 text-center gap-2">
          <Box className="w-8 h-8 text-neutral-500" />
          <p className="text-sm font-medium text-neutral-200">
            {t('3D-voorbeeld niet beschikbaar', '3D preview unavailable')}
          </p>
          <p className="text-xs text-neutral-500 max-w-md">{errorMsg}</p>
        </div>
      )}

      {status === 'ready' && (
        <div className="absolute bottom-4 left-1/2 -translate-x-1/2 flex flex-wrap items-center justify-center gap-1.5 px-3 py-2 rounded-2xl bg-black/90 border border-neutral-800 text-xs text-neutral-300 max-w-[94%]">
          <span className="px-2 text-[11px] text-neutral-500 tabular-nums">
            {stats.meshes > 0 ? `${stats.meshes} meshes · ` : ''}
            {stats.vertices.toLocaleString(locale)} {t('punten', 'vertices')}
          </span>
          <span className="h-3.5 w-px bg-neutral-800" />
          <button
            type="button"
            onClick={() => setWireframe((v) => !v)}
            className={`px-2.5 py-1 rounded-xl transition-colors ${
              wireframe ? 'bg-white text-black font-medium' : 'hover:bg-neutral-900 text-neutral-300'
            }`}
          >
            Wireframe
          </button>
          <button
            type="button"
            onClick={() => setAutoRotate((v) => !v)}
            className={`flex items-center gap-1 px-2.5 py-1 rounded-xl transition-colors ${
              autoRotate ? 'bg-white text-black font-medium' : 'hover:bg-neutral-900 text-neutral-300'
            }`}
          >
            <RotateCw className="w-3.5 h-3.5" />
            <span>{t('Roteren', 'Rotate')}</span>
          </button>
          <button
            type="button"
            onClick={() => setShowGrid((v) => !v)}
            className={`flex items-center gap-1 px-2.5 py-1 rounded-xl transition-colors ${
              showGrid ? 'bg-white text-black font-medium' : 'hover:bg-neutral-900 text-neutral-300'
            }`}
          >
            <Grid3x3 className="w-3.5 h-3.5" />
            <span>{t('Raster', 'Grid')}</span>
          </button>
          <button
            type="button"
            onClick={() => setResetCounter((c) => c + 1)}
            title={t('Camera resetten', 'Reset camera')}
            className="flex items-center gap-1 px-2.5 py-1 rounded-xl hover:bg-neutral-900 text-neutral-300 transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset</span>
          </button>
        </div>
      )}
    </div>
  );
}
