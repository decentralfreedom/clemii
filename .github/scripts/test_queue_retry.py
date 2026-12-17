# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (c) 2026 Clemens Kressmann

import copy
import unittest

from queue_retry import MARKER, capacity_only, pull_request_number, requeue_decision


# Trimmed from the merge queue run for #272 on 16 December 2026 (run 49839568636).
RUN_HEAD = "771cf7848bde6c423aa66e64c37a194a32c0d756"
PR_HEAD = "f2619a5d3648de790be91250548e411ca7a8dc4f"
MAC_JOB = 153569337572
JOBS = [
    {"id": 153569206553, "name": "Select affected components", "conclusion": "success", "runner_id": 1000006237,
     "runner_name": "GitHub Actions 1000006237", "steps": [{"number": 1}]},
    {"id": 153569337662, "name": "Website / Web checks", "conclusion": "success", "runner_id": 1000006247,
     "runner_name": "GitHub Actions 1000006247", "steps": [{"number": 1}]},
    {"id": 153569337999, "name": "Website / Web journeys (1/6)", "conclusion": "skipped", "runner_id": None,
     "runner_name": None, "steps": []},
    {"id": MAC_JOB, "name": "Native / Native build and proof integration", "conclusion": "cancelled",
     "runner_id": 0, "runner_name": "", "steps": []},
    {"id": 153581367583, "name": "CI result", "conclusion": "failure", "runner_id": 1000006265,
     "runner_name": "GitHub Actions 1000006265", "steps": [{"number": 1}, {"number": 2}, {"number": 3}]},
]
ANNOTATIONS = {MAC_JOB: [
    {"annotation_level": "failure", "message": "The job was not acquired by Runner of type hosted even after multiple attempts"},
    {"annotation_level": "notice", "message": "Due to capacity constraints, jobs targeting macOS arm64 runners may experience longer queue times."},
]}
PULL = {
    "id": "PR_kwDOVqJO-M8AAAABXcdzgg", "state": "OPEN", "isDraft": False, "isInMergeQueue": False, "headRefOid": PR_HEAD,
    "comments": ["Looks good."],
    "queueEvents": [
        {"__typename": "AddedToMergeQueueEvent", "createdAt": "2026-12-16T15:57:28Z"},
        {"__typename": "RemovedFromMergeQueueEvent", "reason": "failed_checks", "beforeCommit": {"oid": RUN_HEAD}},
    ],
}
# The first pull request run for f2619a5, before it was queued.
HEAD_TESTED_AT = "2026-12-16T15:52:15Z"


def decision(jobs=JOBS, annotations=ANNOTATIONS, pull=PULL, head_tested_at=HEAD_TESTED_AT):
    return requeue_decision(RUN_HEAD, pull, capacity_only(jobs, annotations), head_tested_at)[0]


def changed(job_id, **fields):
    jobs = copy.deepcopy(JOBS)
    next(job for job in jobs if job["id"] == job_id).update(fields)
    return jobs


class QueueRetryTests(unittest.TestCase):
    def test_a_capacity_cancel_is_requeued(self):
        self.assertTrue(decision())

    def test_a_real_failure_is_not(self):
        self.assertFalse(decision(changed(153569337662, conclusion="failure")))
        # The Mac job ran and failed (exit code 65 on 11 December).
        self.assertFalse(decision(changed(MAC_JOB, conclusion="failure", runner_id=7, runner_name="GitHub Actions 7",
                                          steps=[{"number": 1}])))
        # Selection failed: the aggregate check is not the only other failure.
        self.assertFalse(decision(changed(153569206553, conclusion="failure")))

    def test_a_job_that_started_or_lacks_the_annotation_is_not_capacity(self):
        self.assertFalse(decision(changed(MAC_JOB, steps=[{"number": 1}])))
        self.assertFalse(decision(changed(MAC_JOB, runner_id=7, runner_name="GitHub Actions 7")))
        self.assertFalse(decision(annotations={MAC_JOB: ANNOTATIONS[MAC_JOB][1:]}))
        # A timed-out or otherwise failed job is a real failure.
        self.assertFalse(decision(changed(MAC_JOB, conclusion="timed_out")))

    def test_a_run_without_an_unacquired_job_is_not_capacity(self):
        self.assertFalse(decision([job for job in JOBS if job["id"] != MAC_JOB]))

    def test_a_second_capacity_failure_for_the_same_head_is_not_requeued(self):
        pull = {**PULL, "comments": [*PULL["comments"], "Re-queued.\n\n" + MARKER.format(PR_HEAD)]}
        self.assertFalse(decision(pull=pull))
        # A new head commit gets its own single retry.
        self.assertTrue(decision(pull={**pull, "headRefOid": "b" * 40}))

    def test_a_pull_request_someone_requeued_is_left_alone(self):
        self.assertFalse(decision(pull={**PULL, "isInMergeQueue": True}))
        self.assertFalse(decision(pull={**PULL, "queueEvents": [*PULL["queueEvents"], {"__typename": "AddedToMergeQueueEvent"}]}))

    def test_only_a_removal_for_failed_checks_of_this_run_counts(self):
        events = copy.deepcopy(PULL["queueEvents"])
        events[1]["reason"] = "manually_removed"
        self.assertFalse(decision(pull={**PULL, "queueEvents": events}))
        events[1].update(reason="failed_checks", beforeCommit={"oid": "c" * 40})
        self.assertFalse(decision(pull={**PULL, "queueEvents": events}))
        self.assertFalse(decision(pull={**PULL, "queueEvents": PULL["queueEvents"][:1]}))

    def test_a_head_pushed_after_queueing_is_not_requeued(self):
        # It was never in the failed group, and nobody queued it.
        self.assertFalse(decision(head_tested_at="2026-12-16T16:05:00Z"))
        self.assertFalse(decision(head_tested_at=None))
        events = [{**PULL["queueEvents"][0], "createdAt": None}, PULL["queueEvents"][1]]
        self.assertFalse(decision(pull={**PULL, "queueEvents": events}))

    def test_a_closed_or_draft_pull_request_is_not_requeued(self):
        self.assertFalse(decision(pull={**PULL, "state": "MERGED"}))
        self.assertFalse(decision(pull={**PULL, "isDraft": True}))

    def test_the_pull_request_comes_from_the_queue_branch(self):
        self.assertEqual(pull_request_number(f"gh-readonly-queue/main/pr-272-{'b' * 40}"), 272)
        for branch in ["main", "feat/pr-272", f"gh-readonly-queue/main/pr-x-{'b' * 40}", None]:
            with self.subTest(branch=branch):
                self.assertIsNone(pull_request_number(branch))


if __name__ == "__main__":
    unittest.main()
