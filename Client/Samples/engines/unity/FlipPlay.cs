using System;
using System.Runtime.InteropServices;
using UnityEngine;

// Attach to a uniquely named GameObject, kept alive across scenes.
public sealed class FlipPlay : MonoBehaviour
{
#if UNITY_WEBGL && !UNITY_EDITOR
    [DllImport("__Internal")] static extern void FlipAttach(string name);
    [DllImport("__Internal")] static extern void FlipScore(int value);
    [DllImport("__Internal")] static extern void FlipRequest(int id, string json);
#endif
    [Serializable] class Message
    {
        public string type, mode, phase;
        public bool fresh, started, muted, connected;
        public float[] buttons;
    }

    public event Action<int> PointsChanged;
    public event Action<string> Result;
    bool playing, held;
    int points;
    float seconds;

    void Start()
    {
#if UNITY_WEBGL && !UNITY_EDITOR
        FlipAttach(gameObject.name);
#endif
    }

    void Update()
    {
        if (playing) seconds += Time.deltaTime;
    }

    [UnityEngine.Scripting.Preserve]
    public void OnFlipEvent(string json)
    {
        var e = JsonUtility.FromJson<Message>(json);
        switch (e.type)
        {
            case "run":
                playing = e.mode == "play";
                Time.timeScale = e.mode == "pause" ? 0 : 1;
                AudioListener.pause = e.muted;
                if (e.started || e.fresh)
                {
                    seconds = 0;
                    points = 0;
                    held = false;
                    PointsChanged?.Invoke(0);
                }
                break;
            case "input":
                if (e.phase == "down") Tap();
                break;
            case "gamepad":
                bool down = e.connected && e.buttons.Length > 0 && e.buttons[0] > 0.5f;
                if (down && !held) Tap();
                held = down;
                break;
            case "result":
                Result?.Invoke(json);
                break;
            case "dispose":
                playing = false;
                break;
        }
    }

    void Tap()
    {
        if (!playing || points >= 3) return;
        points++;
        PointsChanged?.Invoke(points);
#if UNITY_WEBGL && !UNITY_EDITOR
        FlipScore(points);
        if (points == 3)
        {
            int ms = Mathf.Max(1, Mathf.RoundToInt(seconds * 1000));
            FlipRequest(1, @"{""kind"":""score"",""board"":""taps"",""score"":3}");
            FlipRequest(2, @"{""kind"":""level"",""level"":""trial"",""passed"":true,""durationMs"":" + ms + "}");
        }
#endif
    }
}
