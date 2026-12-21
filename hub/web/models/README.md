# Building models

Put 3D building models here and reload the scene (no need to restart the hub). They
appear in the city around the tower, on the nearest lots.

- **Format:** glTF. Either one `.glb` file, or a folder with a `.gltf` file and
  its textures (keep the folder as it came). On Sketchfab, choose
  **Download 3D Model → glTF** (or **GLB** where offered) and unzip it here.
- **Size:** anything goes. Each model is scaled to fit a lot (at most 32 m
  across) and to stand at least 15 m tall. With several models, the lots take
  turns between them.
- **Weight:** the Quest has to draw every model. Prefer models under about
  50,000 triangles and 10 MB. Sketchfab shows both on the model's page.
- **Credits:** most free Sketchfab models are CC BY, which requires credit.
  Add a line per model to `credits.json` in this folder, keyed by the file or
  folder name:

  ```json
  {
    "old_building.glb": "Old Building by someauthor (CC BY 4.0)",
    "office_tower": "Office Tower by another (CC BY 4.0)"
  }
  ```

  The credits show in the corner of the scene.
