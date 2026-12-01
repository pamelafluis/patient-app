import { App } from "aws-cdk-lib";
import { PatientAppStack } from "../lib/stack.ts";

const app = new App();
const region = process.env.CDK_DEFAULT_REGION ?? process.env.AWS_REGION;
const budgetEmail = process.env.BUDGET_EMAIL ?? app.node.tryGetContext("budgetEmail");
if (!region) throw new Error("Set AWS_REGION (or configure a default region) before running cdk.");
if (!budgetEmail) throw new Error("Set BUDGET_EMAIL: the address that receives the $5 monthly budget alert.");
// Optional: serve the site at your own address as well (see README, "Use your own domain").
const siteDomain = process.env.SITE_DOMAIN?.trim();
const siteCertArn = process.env.SITE_CERT_ARN?.trim();
if (!!siteDomain !== !!siteCertArn) throw new Error("Set both SITE_DOMAIN and SITE_CERT_ARN, or neither.");
if (siteCertArn && !siteCertArn.startsWith("arn:aws:acm:us-east-1:")) throw new Error("SITE_CERT_ARN must be an ACM certificate in us-east-1 (CloudFront accepts no other region).");

new PatientAppStack(app, "PatientApp", {
  env: { account: process.env.CDK_DEFAULT_ACCOUNT, region },
  budgetEmail,
  customDomain: siteDomain && siteCertArn ? { name: siteDomain, certificateArn: siteCertArn } : undefined,
});
