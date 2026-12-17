# Deploy Kohra Alert on AWS (Free Tier)

Region used throughout: **ap-south-1 (Mumbai)**. Time needed: about 1 hour, plus training.

## 0. One-time setup (your laptop)

1. Create an AWS account (new accounts get Free Tier credits). Turn on MFA for the root user. Create an IAM user or use IAM Identity Center for daily work.
2. Install the [AWS CLI](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html) and the [AWS SAM CLI](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/install-sam-cli.html).
3. Run `aws configure`, then set the region to `ap-south-1`.
4. Set a billing alarm: Billing → Budgets → create a "Zero spend" budget.

## 1. Get the data and build the dataset

```bash
pip install -r requirements-dev.txt
python ml/fetch_data.py        # ~15-30 min the first time, cached after
python ml/build_dataset.py
```

## 2. Train on SageMaker (shows in the demo) or locally

**SageMaker:**
1. S3 → Create bucket, e.g. `kohra-<yourname>-ap-south-1`.
2. IAM → Roles → Create role → AWS service: **SageMaker** → keep `AmazonSageMakerFullAccess` → name it `KohraSageMakerRole`. Copy its ARN.
3. Run:
   ```bash
   python ml/sagemaker_job.py --bucket kohra-<yourname>-ap-south-1 --role-arn arn:aws:iam::<acct>:role/KohraSageMakerRole
   ```
   It uploads to S3, runs the job on `ml.m5.xlarge` (SageMaker free-tier training instance), and writes `src/model/kohra_model.json` + `metrics.json`.
   In the console: SageMaker → Training → Training jobs → `kohra-fog-…`. Logs and metrics are there, which makes a good shot for the video.

**Locally:** `python ml/train.py` (same script, same output).

Commit `src/model/kohra_model.json` and `src/model/metrics.json`.

## 3. Deploy the backend

```bash
sam build
sam deploy --guided      # stack name: kohra-alert, region: ap-south-1, accept defaults
```
Copy the **ApiUrl** output.

Check it works:
```bash
curl https://<api-id>.execute-api.ap-south-1.amazonaws.com/routes
```

## 4. Host the frontend on Amplify

1. AWS Amplify → **Deploy an app** → GitHub → choose this repo, branch `main`. Amplify picks up `amplify.yml`.
2. Under Hosting → **Environment variables**, add `KOHRA_API` = your ApiUrl. Redeploy.
3. Lock CORS to your site:
   ```bash
   sam deploy --parameter-overrides AllowedOrigin=https://main.<id>.amplifyapp.com
   ```

## 5. Test alerts end to end

1. In the app, subscribe with your email and a departure time a few hours from now on a foggy route.
2. Click **Confirm subscription** in the AWS SNS email.
3. Don't wait for the hour; run the sweep now:
   ```bash
   sam remote invoke SweepFunction --stack-name kohra-alert
   ```
   It returns `{"checked": n, "alerts_sent": m}`. An alert email arrives if your route crosses the threshold.

## Cost

Everything fits in the Free Tier at hackathon scale: Lambda, API Gateway, DynamoDB on-demand, SNS email, EventBridge Scheduler, Amplify Hosting, and one short SageMaker training job. Delete the stack after judging if you like: `sam delete --stack-name kohra-alert`.
