using UnityEngine;

// Three bright satellites, one for each confirmed tap.
public sealed class PulseStar : MonoBehaviour
{
    public Material paint;
    int score;

    void Awake()
    {
        GetComponent<FlipPlay>().PointsChanged += value => score = value;
        Application.targetFrameRate = 60;
    }

    static void Disc(float x, float y, float radius, Color color)
    {
        GL.Color(color);
        for (int i = 0; i < 48; ++i)
        {
            float a = i * Mathf.PI / 24f, b = (i + 1) * Mathf.PI / 24f;
            GL.Vertex3(x, y, 0);
            GL.Vertex3(x + Mathf.Cos(a) * radius, y + Mathf.Sin(a) * radius, 0);
            GL.Vertex3(x + Mathf.Cos(b) * radius, y + Mathf.Sin(b) * radius, 0);
        }
    }

    void OnPostRender()
    {
        float w = Screen.width, h = Screen.height, size = Mathf.Min(w, h);
        float x = w * .5f, y = h * .52f, t = Time.timeSinceLevelLoad;
        GL.PushMatrix();
        GL.LoadPixelMatrix(0, w, 0, h);
        paint.SetPass(0);
        GL.Begin(GL.TRIANGLES);
        Disc(x, y, size * .30f, new Color(.13f, .18f, .39f));
        Disc(x, y, size * .28f, new Color(.06f, .08f, .2f));
        Disc(x, y, size * (.13f + .018f * Mathf.Sin(t * 4)), new Color(.31f, .91f, .88f));
        for (int i = 0; i < 3; ++i)
        {
            float a = t + i * Mathf.PI * 2f / 3;
            Color c = i < score ? new Color(1f, .76f, .27f) : new Color(.52f, .51f, .98f);
            Disc(x + Mathf.Cos(a) * size * .29f, y + Mathf.Sin(a) * size * .29f, size * .046f, c);
            Disc(x + (i-1) * size * .095f, y - size * .42f, size * .027f, c);
        }
        GL.End();
        GL.PopMatrix();
    }
}
