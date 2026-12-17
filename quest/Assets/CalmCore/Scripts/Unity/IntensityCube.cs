// Milestone 1 visual: the cube grows and warms up as the Mac's intensity
// slider goes from 0 to 1. Colours match the phone app.
using UnityEngine;

namespace CalmCore
{
    public sealed class IntensityCube : MonoBehaviour
    {
        [SerializeField] private CalmCoreClient client;
        [SerializeField] private float minSize = 0.15f;
        [SerializeField] private float maxSize = 0.5f;
        [SerializeField] private Color calmColor = new Color(0.31f, 0.70f, 0.75f);
        [SerializeField] private Color intenseColor = new Color(0.90f, 0.45f, 0.29f);
        [Tooltip("How fast the cube follows the slider. Higher is snappier.")]
        [SerializeField] private float followSpeed = 12f;

        private Renderer _renderer;
        private MaterialPropertyBlock _block;
        private float _shown;

        private static readonly int BaseColor = Shader.PropertyToID("_BaseColor");
        private static readonly int LegacyColor = Shader.PropertyToID("_Color");

        private void Awake()
        {
            _renderer = GetComponent<Renderer>();
            _block = new MaterialPropertyBlock();
            if (client == null) client = FindAnyObjectByType<CalmCoreClient>();
        }

        private void Update()
        {
            var target = client != null ? client.Intensity : 0f;
            _shown = Mathf.Lerp(_shown, target, 1f - Mathf.Exp(-followSpeed * Time.deltaTime));

            transform.localScale = Vector3.one * Mathf.Lerp(minSize, maxSize, _shown);
            transform.Rotate(0f, 20f * Time.deltaTime, 0f);

            if (_renderer == null) return;
            var color = Color.Lerp(calmColor, intenseColor, _shown);
            _renderer.GetPropertyBlock(_block);
            _block.SetColor(BaseColor, color); // URP Lit
            _block.SetColor(LegacyColor, color); // Built-in Standard
            _renderer.SetPropertyBlock(_block);
        }
    }
}
