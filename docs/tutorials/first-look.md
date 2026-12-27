# Take a first look at SignLab

This tour of the public site takes a few minutes. It needs no camera, model or participant material.

## Start the site

Install Node.js 24.20.0 and npm 11.19.0. From the repository root, run

```sh
cd apps/demo
npm ci
npm run dev
```

Open the printed URL. Use **Menu** on a narrow screen.

## Walk through it

1. **Overview** introduces the platform. Toggle the lines to inspect the 21 landmarks. **Studio**
   opens the same four-chapter storyboard with sample inputs. Pick a chapter or use **Next
   chapter**.
2. **Demo** illustrates **Hello**. Choose **Start**, **Move** or **Finish**, play or pause the
   six-second sequence, drag the slider or use its arrow keys. A transcript is available. The
   wrist-relative hand drawing comes from the original public `HandDiagram`. Poses, labels and
   schematic artwork follow [approved Version 2](../design/v2/SignLab-Public-v2.html). No
   participant material, prediction, camera access or model is involved.
3. **Engineering** separates working tools from planned integrations. **About** explains the
   five-gesture scope and limitations.
4. On **Overview**, choose a classifier and follow **Explore the evidence**. In **Research**, hold a
   classifier or an input fixed, switch between the matched and full sets, then compare accuracy,
   median and p95 CPU time, or parameters. The cards show each seed and checkpoint size.

## Next steps

- [Turn on local recognition](../how-to/enable-local-recognition.md) to try the camera
- [Train your first model](train-a-synthetic-model.md) on synthetic data
- See the [results of each study](https://github.com/peterbucci/signlab-research)
