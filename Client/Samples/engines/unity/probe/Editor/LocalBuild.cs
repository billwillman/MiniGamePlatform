using UnityEngine;
using UnityEditor;
using UnityEditor.Build.Reporting;
using UnityEditor.SceneManagement;

public static class LocalBuild
{
    public static void Export()
    {
        var scene = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single);
        var root = new GameObject("StarProbe");
        var cam = root.AddComponent<Camera>();
        cam.clearFlags = CameraClearFlags.SolidColor;
        cam.backgroundColor = new Color(.03f, .045f, .13f);
        cam.orthographic = true;
        root.AddComponent<FlipPlay>();
        var mat = new Material(Shader.Find("Hidden/Internal-Colored"));
        AssetDatabase.CreateAsset(mat, "Assets/Probe.mat");
        root.AddComponent<PulseStar>().paint = mat;
        const string path = "Assets/Probe.unity";
        if (!EditorSceneManager.SaveScene(scene, path)) throw new System.Exception("Scene was not saved");
        PlayerSettings.WebGL.compressionFormat = WebGLCompressionFormat.Disabled;
        PlayerSettings.WebGL.dataCaching = false;
        PlayerSettings.WebGL.exceptionSupport = WebGLExceptionSupport.None;
        PlayerSettings.companyName = "FlipPlay";
        PlayerSettings.productName = "StarProbe";
        PlayerSettings.SetManagedStrippingLevel(BuildTargetGroup.WebGL, ManagedStrippingLevel.High);
        PlayerSettings.SetIl2CppCodeGeneration(UnityEditor.Build.NamedBuildTarget.WebGL, UnityEditor.Build.Il2CppCodeGeneration.OptimizeSize);
        PlayerSettings.SetUseDefaultGraphicsAPIs(BuildTarget.WebGL, false);
        PlayerSettings.SetGraphicsAPIs(BuildTarget.WebGL, new[] {UnityEngine.Rendering.GraphicsDeviceType.OpenGLES3});
        var result = BuildPipeline.BuildPlayer(new[] { path }, "Star", BuildTarget.WebGL, BuildOptions.None);
        if (result.summary.result != BuildResult.Succeeded) throw new System.Exception("WebGL export failed");
    }
}
