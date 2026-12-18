"""Run ml/train.py as an Amazon SageMaker training job (boto3 only).

    python ml/sagemaker_job.py --bucket <your-bucket> --role-arn <SageMaker execution role ARN>

Steps: upload dataset + source to S3, start a script-mode job on the managed
XGBoost 1.7 container (ml.m5.xlarge), wait, download model.tar.gz and unpack
kohra_model.json + metrics.json into src/model/ for the Lambda.
"""
from __future__ import annotations

import argparse
import io
import os
import tarfile
import time

import boto3

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.join(HERE, "..")
IMAGES = {
    "ap-south-1": "720646828776.dkr.ecr.ap-south-1.amazonaws.com/sagemaker-xgboost:1.7-1",
    "ap-southeast-2": "783357654285.dkr.ecr.ap-southeast-2.amazonaws.com/sagemaker-xgboost:1.7-1",
    "us-east-1": "683313688378.dkr.ecr.us-east-1.amazonaws.com/sagemaker-xgboost:1.7-1",
}


def source_tarball() -> bytes:
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w:gz") as tar:
        tar.add(os.path.join(HERE, "train.py"), arcname="train.py")
        best = os.path.join(ROOT, "src", "model", "best_params.json")
        if os.path.exists(best):
            tar.add(best, arcname="best_params.json")
        tar.add(os.path.join(ROOT, "src", "kohra"), arcname="kohra", filter=lambda t: None if "__pycache__" in t.name else t)
    return buf.getvalue()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--bucket", required=True)
    ap.add_argument("--role-arn", required=True)
    ap.add_argument("--region", default=os.environ.get("AWS_REGION", "ap-southeast-2"))
    ap.add_argument("--instance", default="ml.m5.xlarge")  # in the SageMaker free tier
    ap.add_argument("--image-uri")
    args = ap.parse_args()

    s3 = boto3.client("s3", region_name=args.region)
    sm = boto3.client("sagemaker", region_name=args.region)
    job = f"kohra-fog-{time.strftime('%Y%m%d-%H%M%S')}"
    prefix = f"kohra/{job}"

    s3.upload_file(os.path.join(HERE, "data", "dataset.csv.gz"), args.bucket, f"kohra/data/dataset.csv.gz")
    s3.put_object(Bucket=args.bucket, Key=f"{prefix}/source/sourcedir.tar.gz", Body=source_tarball())

    sm.create_training_job(
        TrainingJobName=job,
        RoleArn=args.role_arn,
        AlgorithmSpecification={"TrainingImage": args.image_uri or IMAGES[args.region], "TrainingInputMode": "File"},
        HyperParameters={
            "sagemaker_program": "train.py",
            "sagemaker_submit_directory": f"s3://{args.bucket}/{prefix}/source/sourcedir.tar.gz",
        },
        InputDataConfig=[
            {
                "ChannelName": "train",
                "DataSource": {"S3DataSource": {"S3DataType": "S3Prefix", "S3Uri": f"s3://{args.bucket}/kohra/data/", "S3DataDistributionType": "FullyReplicated"}},
            }
        ],
        OutputDataConfig={"S3OutputPath": f"s3://{args.bucket}/{prefix}/output"},
        ResourceConfig={"InstanceType": args.instance, "InstanceCount": 1, "VolumeSizeInGB": 5},
        StoppingCondition={"MaxRuntimeInSeconds": 3600},
    )
    print("started", job)
    while True:
        d = sm.describe_training_job(TrainingJobName=job)
        status = d["TrainingJobStatus"]
        print(time.strftime("%H:%M:%S"), status, d.get("SecondaryStatus", ""))
        if status in ("Completed", "Failed", "Stopped"):
            break
        time.sleep(30)
    if status != "Completed":
        raise SystemExit(f"training job {status}: {d.get('FailureReason')}")

    key = f"{prefix}/output/{job}/output/model.tar.gz"
    body = s3.get_object(Bucket=args.bucket, Key=key)["Body"].read()
    out = os.path.join(ROOT, "src", "model")
    os.makedirs(out, exist_ok=True)
    with tarfile.open(fileobj=io.BytesIO(body)) as tar:
        for m in tar.getmembers():
            if m.name in ("kohra_model.json", "metrics.json"):
                with open(os.path.join(out, m.name), "wb") as f:
                    f.write(tar.extractfile(m).read())
    print("model saved to", out)


if __name__ == "__main__":
    main()
