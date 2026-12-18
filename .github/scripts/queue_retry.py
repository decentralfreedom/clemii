# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (c) 2026 Clemens Kressmann
"""Put a pull request back in the merge queue once when no runner ever took a job.

GitHub's macOS arm64 runners sometimes have no capacity: the queued Mac job is
cancelled after about 15 minutes with "The job was not acquired by Runner of type
hosted even after multiple attempts", "CI result" fails, and the merge queue removes
the pull request although nothing was tested. This script tells that apart from a
real failure and re-queues once per pull request head commit. Anything it does not
recognise leaves the pull request out of the queue, as before.

  queue_retry.py decide   reads the finished CI run (GITHUB_TOKEN, read only) and
                          writes requeue, number, pull_request_id and head_sha outputs.
  queue_retry.py requeue  comments and enqueues with the App token (GH_TOKEN).
"""

import json
import os
import re
import subprocess
import sys
import time


# GitHub's annotation on a job that no hosted runner picked up.
NOT_ACQUIRED = "was not acquired by Runner"
# The aggregate required check, which fails because a selected job did not pass.
AGGREGATE_JOB = "CI result"
# The merge queue's own branch for the group that tested pull request N.
QUEUE_BRANCH = re.compile(r"gh-readonly-queue/.+/pr-(\d+)-[0-9a-f]{40}")
# One automatic re-queue per pull request head commit, recorded in its comment.
MARKER = "<!-- clemii-queue-retry head={} -->"
# The removal appears shortly after the run completes (23 seconds for #272).
REMOVAL_WAIT_SECONDS, REMOVAL_POLL_SECONDS = 300, 15


def pull_request_number(head_branch):
    """The pull request a merge group branch tested, or None."""
    match = QUEUE_BRANCH.fullmatch(head_branch or "")
    return int(match.group(1)) if match else None


def never_acquired(job, annotations):
    """Whether a job was cancelled before any runner took it."""
    return (job.get("conclusion") == "cancelled" and not job.get("steps")
            and not job.get("runner_id") and not job.get("runner_name")
            and any(NOT_ACQUIRED in (annotation.get("message") or "") for annotation in annotations))


def capacity_only(jobs, annotations):
    """Whether the run failed only because no runner took a job, and why.

    annotations maps a job id to its check run annotations. Every job must have
    passed or been skipped, except jobs that never started and the aggregate
    check that fails because of them.
    """
    unacquired, other = [], []
    for job in jobs:
        if job.get("conclusion") in {"success", "skipped"}:
            continue
        if never_acquired(job, annotations.get(job.get("id"), [])):
            unacquired.append(job["name"])
        elif job.get("name") != AGGREGATE_JOB:
            other.append(f"{job.get('name')} ({job.get('conclusion') or job.get('status')})")
    if other:
        return False, "Real failure, not runner capacity: " + ", ".join(other) + "."
    if not unacquired:
        return False, "No job was left without a runner."
    return True, "No runner took: " + ", ".join(unacquired) + "."


def requeue_decision(run_head_sha, pull, capacity, head_tested_at):
    """Whether to put the pull request back in the queue, and why.

    pull is the GraphQL pull request: state, isDraft, isInMergeQueue, headRefOid,
    comments (bodies) and its merge queue timeline events, oldest first.
    head_tested_at is when the first pull request run for headRefOid was created
    (None without one): a head pushed after the pull request was queued was never
    in the failed group, so nobody asked for it to be queued.
    """
    ok, why = capacity
    if not ok:
        return False, why
    if pull.get("state") != "OPEN" or pull.get("isDraft"):
        return False, "The pull request is no longer open and ready."
    events = pull.get("queueEvents", [])
    removal = next((index for index, event in enumerate(events) if event.get("__typename") == "RemovedFromMergeQueueEvent"
                    and (event.get("beforeCommit") or {}).get("oid") == run_head_sha), None)
    if removal is None:
        return False, "The merge queue did not remove the pull request for this run."
    if events[removal].get("reason") != "failed_checks":
        return False, f"Removed from the queue for another reason ({events[removal].get('reason')})."
    if pull.get("isInMergeQueue") or any(event.get("__typename") == "AddedToMergeQueueEvent" for event in events[removal + 1:]):
        return False, "Someone has put the pull request back in the queue already."
    added = next((event.get("createdAt") for event in reversed(events[:removal])
                  if event.get("__typename") == "AddedToMergeQueueEvent"), None)
    if not added or not head_tested_at or head_tested_at >= added:
        return False, f"The head {pull.get('headRefOid')} may have been pushed after the pull request was queued."
    marker = MARKER.format(pull.get("headRefOid"))
    if any(marker in (body or "") for body in pull.get("comments", [])):
        return False, f"Already re-queued once for {pull.get('headRefOid')}; a person decides now."
    return True, why + " Re-queueing once."


def gh(*args, data=None):
    output = subprocess.check_output(["gh", *args], input=data)
    return json.loads(output) if output.strip() else None


PULL_QUERY = """
query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      id state isDraft isInMergeQueue headRefOid
      comments(last: 100) { nodes { body } }
      timelineItems(last: 20, itemTypes: [ADDED_TO_MERGE_QUEUE_EVENT, REMOVED_FROM_MERGE_QUEUE_EVENT]) {
        nodes {
          __typename
          ... on AddedToMergeQueueEvent { createdAt }
          ... on RemovedFromMergeQueueEvent { reason beforeCommit { oid } }
        }
      }
    }
  }
}
"""


def fetch_pull(repository, number):
    owner, name = repository.split("/", 1)
    result = gh("api", "graphql", "-f", f"query={PULL_QUERY}", "-f", f"owner={owner}", "-f", f"name={name}",
                "-F", f"number={number}")
    pull = result["data"]["repository"]["pullRequest"]
    pull["comments"] = [node["body"] for node in pull.pop("comments")["nodes"]]
    pull["queueEvents"] = pull.pop("timelineItems")["nodes"]
    return pull


def decide(repository, run_id):
    run = gh("api", f"repos/{repository}/actions/runs/{run_id}")
    outputs = {"requeue": "false"}
    number = pull_request_number(run.get("head_branch"))
    if run.get("event") != "merge_group" or run.get("conclusion") != "failure" or number is None:
        return outputs, "Not a failed merge queue run."
    jobs = [job for page in gh("api", "--paginate", "--slurp", f"repos/{repository}/actions/runs/{run_id}/jobs?filter=latest&per_page=100")
            for job in page["jobs"]]
    annotations = {job["id"]: gh("api", f"repos/{repository}/check-runs/{job['id']}/annotations") or []
                   for job in jobs if job.get("conclusion") == "cancelled" and not job.get("steps")}
    capacity = capacity_only(jobs, annotations)
    if not capacity[0]:
        return outputs, f"#{number}: {capacity[1]}"
    deadline = time.monotonic() + REMOVAL_WAIT_SECONDS
    while True:
        pull = fetch_pull(repository, number)
        removed = any((event.get("beforeCommit") or {}).get("oid") == run["head_sha"] for event in pull["queueEvents"])
        if removed or time.monotonic() >= deadline:
            break
        time.sleep(REMOVAL_POLL_SECONDS)
    runs = gh("api", f"repos/{repository}/actions/runs?head_sha={pull['headRefOid']}&event=pull_request&per_page=100")
    head_tested_at = min((item["created_at"] for item in runs["workflow_runs"]), default=None)
    requeue, why = requeue_decision(run["head_sha"], pull, capacity, head_tested_at)
    if requeue:
        outputs.update(requeue="true", number=str(number), pull_request_id=pull["id"], head_sha=pull["headRefOid"])
    return outputs, f"#{number}: {why}"


ENQUEUE = """
mutation($id: ID!, $head: GitObjectID!) {
  enqueuePullRequest(input: {pullRequestId: $id, expectedHeadOid: $head}) { mergeQueueEntry { position } }
}
"""


def requeue(repository, number, pull_request_id, head_sha, run_url):
    # The marker goes first: if enqueueing fails, no later run retries this commit again.
    body = (f"No GitHub runner took a job in [this merge queue run]({run_url}) (macOS runner capacity), so nothing "
            f"was tested. Put back in the merge queue once automatically for {head_sha[:7]}; another capacity "
            f"failure of this commit needs a person to re-queue it.\n\n{MARKER.format(head_sha)}")
    gh("api", f"repos/{repository}/issues/{number}/comments", "--input", "-", data=json.dumps({"body": body}).encode())
    entry = gh("api", "graphql", "-f", f"query={ENQUEUE}", "-f", f"id={pull_request_id}", "-f", f"head={head_sha}")
    return f"#{number} is back in the merge queue at position {entry['data']['enqueuePullRequest']['mergeQueueEntry']['position']}."


def main():
    command, repository = sys.argv[1], os.environ["GITHUB_REPOSITORY"]
    if command == "decide":
        outputs, message = decide(repository, os.environ["RUN_ID"])
        if path := os.environ.get("GITHUB_OUTPUT"):
            with open(path, "a") as output:
                output.writelines(f"{key}={value}\n" for key, value in outputs.items())
    elif command == "requeue":
        message = requeue(repository, os.environ["NUMBER"], os.environ["PULL_REQUEST_ID"], os.environ["HEAD_SHA"],
                          os.environ["RUN_URL"])
    else:
        raise SystemExit(f"Unknown command {command}.")
    print(message)
    if summary := os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(summary, "a") as output:
            output.write(message + "\n")


if __name__ == "__main__":
    main()
