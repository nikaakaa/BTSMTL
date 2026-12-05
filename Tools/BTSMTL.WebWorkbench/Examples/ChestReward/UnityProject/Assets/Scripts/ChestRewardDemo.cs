using System.IO;
using UnityEngine;

namespace BTSMTL.Examples.ChestReward
{
    public sealed class ChestRewardDemo : MonoBehaviour
    {
        private Transform _lid;
        private TextMesh _wallet;
        private TextMesh _status;
        private int _amount;
        private bool _opened;

        public int Coins { get; private set; }

        private void Start()
        {
            CreateScene();
            ReadGraph();
        }

        private void Update()
        {
            if (Input.GetKeyDown(KeyCode.R)) ReadGraph();
            if (Input.GetKeyDown(KeyCode.Space)) OpenChest();
        }

        public void ReadGraph()
        {
            var path = Path.Combine(Application.streamingAssetsPath, "Authoring", "Graphs", "chest-reward", "graph.json");
            _amount = ChestRewardGraph.Read(path);
            _opened = false;
            Coins = 0;
            _lid.localRotation = Quaternion.identity;
            ShowWallet();
            _status.text = $"Graph loaded   •   {_amount} coins";
        }

        public void OpenChest()
        {
            if (_opened) return;

            _opened = true;
            Coins = _amount;
            _lid.localRotation = Quaternion.Euler(64f, 0f, 0f);
            ShowWallet();
            _status.text = $"Chest opened   •   +{Coins} coins";
        }

        private void ShowWallet()
        {
            _wallet.text = $"Coins   {Coins}";
        }

        private void CreateScene()
        {
            Color backdrop = new(0.07f, 0.09f, 0.17f);
            Color surface = new(0.14f, 0.17f, 0.29f);
            Color timber = new(0.38f, 0.18f, 0.08f);
            Color lidColor = new(0.60f, 0.31f, 0.12f);
            Color brass = new(0.93f, 0.65f, 0.24f);
            Color paper = new(0.98f, 0.91f, 0.77f);

            var camera = new GameObject("Game Camera").AddComponent<Camera>();
            camera.transform.SetPositionAndRotation(new Vector3(0f, 3.0f, -8f),
                Quaternion.LookRotation(new Vector3(0f, -2f, 8f)));
            camera.orthographic = true;
            camera.orthographicSize = 2.7f;
            camera.clearFlags = CameraClearFlags.SolidColor;
            camera.backgroundColor = backdrop;

            var sunlight = new GameObject("Warm key light").AddComponent<Light>();
            sunlight.type = LightType.Directional;
            sunlight.color = new Color(1f, 0.92f, 0.77f);
            sunlight.intensity = 1.2f;
            sunlight.transform.rotation = Quaternion.Euler(38f, -32f, 0f);
            RenderSettings.ambientLight = new Color(0.37f, 0.38f, 0.48f);

            Block(transform, "Platform", new Vector3(0f, -0.14f, 0f), new Vector3(4.5f, 0.28f, 3.1f), surface);
            Block(transform, "Chest body", new Vector3(0f, 0.49f, 0f), new Vector3(2.35f, 0.98f, 1.5f), timber);
            Block(transform, "Lower trim", new Vector3(0f, 0.09f, 0f), new Vector3(2.43f, 0.18f, 1.57f), brass);
            _lid = new GameObject("Lid hinge").transform;
            _lid.SetParent(transform, false);
            _lid.localPosition = new Vector3(0f, 0.99f, 0.75f);
            Block(_lid, "Chest lid", new Vector3(0f, 0.17f, -0.75f), new Vector3(2.44f, 0.34f, 1.57f), lidColor);
            Block(_lid, "Front trim", new Vector3(0f, 0.10f, -1.54f), new Vector3(2.4f, 0.15f, 0.07f), brass);
            Block(_lid, "Latch", new Vector3(0f, -0.01f, -1.59f), new Vector3(0.32f, 0.34f, 0.11f), brass);
            Block(transform, "Inside", new Vector3(0f, 0.99f, 0f), new Vector3(2.19f, 0.02f, 1.34f), backdrop);

            var font = Resources.GetBuiltinResource<Font>("LegacyRuntime.ttf");
            Label(camera.transform, font, "Chest reward", -1.25f, 2.08f, 0.076f, paper);
            _wallet = Label(camera.transform, font, "", 2.05f, 2.08f, 0.058f, new Color(1f, 0.81f, 0.45f));
            _status = Label(camera.transform, font, "", 0f, -1.82f, 0.045f, paper);
            Label(camera.transform, font, "SPACE  Open chest     R  Read graph again", 0f, -2.22f, 0.036f, paper);
        }

        private static void Block(Transform parent, string name, Vector3 position, Vector3 size, Color color)
        {
            var block = GameObject.CreatePrimitive(PrimitiveType.Cube);
            block.name = name;
            block.transform.SetParent(parent, false);
            block.transform.localPosition = position;
            block.transform.localScale = size;
            block.GetComponent<Renderer>().material.color = color;
        }

        private static TextMesh Label(Transform camera, Font font, string content, float x, float y, float size, Color color)
        {
            var label = new GameObject("Label").AddComponent<TextMesh>();
            label.transform.SetParent(camera, false);
            label.transform.localPosition = new Vector3(x, y, 2f);
            label.font = font;
            label.GetComponent<MeshRenderer>().sharedMaterial = font.material;
            label.fontSize = 64;
            label.characterSize = size;
            label.anchor = TextAnchor.MiddleCenter;
            label.alignment = TextAlignment.Center;
            label.color = color;
            label.text = content;
            return label;
        }
    }
}
