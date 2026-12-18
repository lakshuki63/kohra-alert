# Deploy Kohra Alert on AWS (Free Tier)

Region used throughout: **ap-southeast-2 (Sydney)**. Mumbai (ap-south-1) is closer to the users, but the account used here cannot run services there. Any region works, because the API only calls Open-Meteo. Time needed: about 1 hour, plus training.

## 0. One-time setup (your laptop)

1. Create an AWS account (new accounts get Free Tier credits). Turn on MFA for the root user. Create an IAM user or use IAM Identity Center for daily work.
2. Install the [AWS CLI](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html) and the [AWS SAM CLI](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/install-sam-cli.html).
3. Run `aws configure`, then set the region to `ap-southeast-2`. Never paste keys into a chat or commit them.
4. Set a budget alert: Billing → Budgets → monthly budget of $20, emails at 50 % and 100 %.
5. Check the SageMaker quota early: Service Quotas → Amazon SageMaker → "ml.m5.xlarge for training job usage". New accounts can have 0, and an increase can take a day or more.

## 1. Get the data and build the dataset

```bash
pip install -r requirements-dev.txt
python ml/fetch_data.py        # ~20 min the first time, cached after; rerun if a download fails
python ml/build_dataset.py
```

## 2. Train on SageMaker (shows in the demo) or locally

**SageMaker:**
1. S3 → Create bucket, e.g. `kohra-<yourname>-ap-southeast-2`.
2. IAM → Roles → Create role → AWS service: **SageMaker** → keep `AmazonSageMakerFullAccess` → name it `KohraSageMakerRole`. Copy its ARN.
3. Run:
   ```bash
   python ml/sagemaker_job.py --bucket kohra-<yourname>-ap-southeast-2 --role-arn arn:aws:iam::<acct>:role/KohraSageMakerRole
   ```
   It uploads to S3, runs the job on `ml.m5.xlarge` (SageMaker free-tier training instance), and writes `src/model/kohra_model.json` + `metrics.json`.
   In the console: SageMaker → Training → Training jobs → `kohra-fog-…`. Logs and metrics are there, which makes a good shot for the video.

**Locally:** `python ml/train.py` (same script, same output).

**Tune overnight (optional):** `python ml/overnight.py --hours 7` tunes, retrains and reruns the backtest. Tuned parameters are used only if they beat the defaults on the validation winter.

Commit everything in `src/model/` (model, metrics, backtest, best parameters).

## 3. Deploy the backend

```bash
.venv\Scripts\activate   # sam build needs a Python 3.13 that has pip
sam build
sam deploy --guided      # stack name: kohra-alert, region: ap-southeast-2, AlarmEmail: your email
```
Confirm the "Kohra Alert ops" email from AWS to receive error alarms.

Copy the **ApiUrl** output.

Check it works:
```bash
curl https://<api-id>.execute-api.ap-southeast-2.amazonaws.com/routes
```

Fill the 30-day track record once. After that it updates itself daily at 18:00 IST:
```bash
sam remote invoke VerifyFunction --stack-name kohra-alert --event '{"backfill_days": 30}'
```

## 4. Host the frontend on Amplify

1. AWS Amplify → **Deploy an app** → GitHub → choose this repo, branch `main`. Amplify picks up `amplify.yml`.
2. Under Hosting → **Environment variables**, add `KOHRA_API` = your ApiUrl. Redeploy.
3. Lock CORS to your site:
   ```bash
   sam deploy --parameter-overrides AllowedOrigin=https://main.<id>.amplifyapp.com AlarmEmail=<your email>
   ```

## 5. Test alerts end to end

1. In the app, subscribe with your email and a departure time a few hours from now on a foggy route.
2. Click **Confirm subscription** in the AWS SNS email.
3. Don't wait for the hour; run the sweep now:
   ```bash
   sam remote invoke SweepFunction --stack-name kohra-alert
   ```
   It returns `{"checked": n, "alerts_sent": m, "failed": 0}`. An alert email arrives if your route crosses the threshold.

## Cost

Everything fits in the Free Tier at hackathon scale: Lambda, API Gateway, DynamoDB on-demand, SNS email, EventBridge Scheduler, Amplify Hosting, and one short SageMaker training job. Delete the stack after judging if you like: `sam delete --stack-name kohra-alert`.
