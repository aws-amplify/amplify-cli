#!/bin/bash -e

source ./scripts/cloud-cli-utils.sh
export CURR_BRANCH=$(git branch --show-current)
export E2E_ROLE_NAME=CodeBuildE2E
export E2E_PROFILE_NAME=AmplifyCLIE2E
export E2E_PROJECT_NAME=AmplifyCLI-E2E-Testing

function cloudE2ELocal {
    echo Running Local E2E Test Suite
    triggerProjectBatch $E2E_ACCOUNT_LOCAL $E2E_ROLE_NAME "${E2E_PROFILE_NAME}Local" $E2E_PROJECT_NAME $CURR_BRANCH
}
function cloudE2EBeta {
    echo Running Beta E2E Test Suite
    triggerProjectBatch $E2E_ACCOUNT_BETA $E2E_ROLE_NAME "${E2E_PROFILE_NAME}Beta" $E2E_PROJECT_NAME $CURR_BRANCH
}
function cloudE2E {
    echo Running Prod E2E Test Suite
    if [[ -n "$USER" ]]; then
        export TARGET_BRANCH=run-cb-e2e/$USER/$CURR_BRANCH
    elif [[ -n "$USERNAME" ]]; then
        export TARGET_BRANCH=run-cb-e2e/$USERNAME/$CURR_BRANCH
    else
        echo "Error: Both USER and USERNAME variables are not set."
        exit 1
    fi
    git push $(git remote -v | grep aws-amplify/amplify-cli | head -n1 | awk '{print $1;}') $CURR_BRANCH:$TARGET_BRANCH --no-verify --force-with-lease
    triggerProjectBatch $E2E_ACCOUNT_PROD $E2E_ROLE_NAME "${E2E_PROFILE_NAME}Prod" $E2E_PROJECT_NAME $TARGET_BRANCH
}
# Alternative split execution mode: fires TWO separate CodeBuild batches against the SAME
# AmplifyCLI-E2E-Testing project — one Linux-only, one Windows-only — via --buildspec-override.
# This dodges the CoFaWorkflows orchestrator "Internal Service Error" that faults when a single
# batch fans out ~250 shards, by giving each orchestration workflow roughly half the graph and
# isolating Windows. Both batches share artifacts through the source-version-keyed S3 caches.
# The combined-batch cloudE2E above is left intact; this is purely additive.
function cloudE2ESplit {
    echo Running Prod E2E Test Suite in SPLIT mode "(separate Linux + Windows batches)"
    if [[ -n "$USER" ]]; then
        export TARGET_BRANCH=run-cb-e2e/$USER/$CURR_BRANCH
    elif [[ -n "$USERNAME" ]]; then
        export TARGET_BRANCH=run-cb-e2e/$USERNAME/$CURR_BRANCH
    else
        echo "Error: Both USER and USERNAME variables are not set."
        exit 1
    fi
    git push $(git remote -v | grep aws-amplify/amplify-cli | head -n1 | awk '{print $1;}') $CURR_BRANCH:$TARGET_BRANCH --no-verify --force-with-lease
    echo "--- Triggering Linux batch ---"
    triggerProjectBatch $E2E_ACCOUNT_PROD $E2E_ROLE_NAME "${E2E_PROFILE_NAME}Prod" $E2E_PROJECT_NAME $TARGET_BRANCH "" codebuild_specs/e2e_workflow_linux_generated.yml 360
    LINUX_BATCH_ID=$RESULT
    echo "--- Triggering Windows batch ---"
    triggerProjectBatch $E2E_ACCOUNT_PROD $E2E_ROLE_NAME "${E2E_PROFILE_NAME}Prod" $E2E_PROJECT_NAME $TARGET_BRANCH "" codebuild_specs/e2e_workflow_windows_generated.yml 360
    WINDOWS_BATCH_ID=$RESULT
    echo "Both batches triggered. Use the two Batch IDs printed above with 'yarn wait-for-all-codebuild-split <linuxBatchId> <windowsBatchId>' to poll aggregate pass/fail."
    # CodeBuild reports status for the commit it built. When the pushed branch is not the PR head
    # (for example a local branch merged with the base branch), set E2E_STATUS_SHA to the PR head so
    # the result shows up on the PR.
    STATUS_SHA=${E2E_STATUS_SHA:-$(git rev-parse HEAD)}
    postE2EStatus $STATUS_SHA pending "Split E2E (Linux and Windows) started" "$(batchConsoleUrl $LINUX_BATCH_ID)" || true
    if [[ "${E2E_STATUS_WATCH:-1}" == "0" ]]; then
        echo "To post the combined result on commit $STATUS_SHA once both batches finish, run:"
        echo "  yarn cloud-e2e-split-status $STATUS_SHA $LINUX_BATCH_ID $WINDOWS_BATCH_ID"
        return
    fi
    # Watch both batches in a detached background process and post the combined status when they
    # finish. It keeps running after this command returns, but stops if the machine sleeps for long
    # or restarts; the command printed in the log can then be run by hand.
    local watch_log="${TMPDIR:-/tmp}/cloud-e2e-split-status-${STATUS_SHA:0:10}.log"
    nohup bash -c 'source ./scripts/cloud-e2e.sh && cloudE2ESplitStatus "$0" "$@"' \
        "$STATUS_SHA" "$LINUX_BATCH_ID" "$WINDOWS_BATCH_ID" > "$watch_log" 2>&1 < /dev/null &
    disown
    echo "Watching both batches in the background (pid $!). The combined status for $STATUS_SHA is posted automatically."
    echo "Progress: tail -f $watch_log"
    echo "Set E2E_STATUS_WATCH=0 to disable, or run manually: yarn cloud-e2e-split-status $STATUS_SHA $LINUX_BATCH_ID $WINDOWS_BATCH_ID"
}

E2E_STATUS_REPO=${E2E_STATUS_REPO:-aws-amplify/amplify-cli}
# Must match the context CodeBuild uses, so the combined status replaces the per-batch ones.
E2E_STATUS_CONTEXT="AWS CodeBuild BuildBatch us-east-1 (${E2E_PROJECT_NAME})"

function batchConsoleUrl {
    echo "https://us-east-1.console.aws.amazon.com/codesuite/codebuild/$E2E_ACCOUNT_PROD/projects/$E2E_PROJECT_NAME/batch/$1?region=us-east-1"
}

# Usage: postE2EStatus <sha> <pending|success|failure|error> <description> [target_url]
function postE2EStatus {
    gh api -X POST "repos/$E2E_STATUS_REPO/statuses/$1" \
        -f state="$2" \
        -f context="$E2E_STATUS_CONTEXT" \
        -f description="$3" \
        -f target_url="$4" > /dev/null
}

# The two split batches report under one status name, so each overwrites the other on GitHub and
# neither means "both passed". This waits for both batches, then posts one combined status.
# Usage: cloudE2ESplitStatus <sha> <linuxBatchId> <windowsBatchId>
function cloudE2ESplitStatus {
    local sha=$1 linux_id=$2 windows_id=$3
    if [[ -z "$sha" || -z "$linux_id" || -z "$windows_id" ]]; then
        echo "Usage: yarn cloud-e2e-split-status <sha> <linuxBatchId> <windowsBatchId>"
        exit 1
    fi
    local profile="${E2E_PROFILE_NAME}Prod"
    local linux_status windows_status
    while true; do
        # Credentials are short lived and this can run for hours, so refresh on every poll.
        authenticate $E2E_ACCOUNT_PROD $E2E_ROLE_NAME "$profile"
        linux_status=$(aws codebuild batch-get-build-batches --profile "$profile" --ids "$linux_id" --query 'buildBatches[0].buildBatchStatus' --output text)
        windows_status=$(aws codebuild batch-get-build-batches --profile "$profile" --ids "$windows_id" --query 'buildBatches[0].buildBatchStatus' --output text)
        echo "Linux: $linux_status - Windows: $windows_status"
        if [[ "$linux_status" == "None" || "$windows_status" == "None" ]]; then
            echo "Could not read one of the batches. Not posting a status."
            exit 1
        fi
        if [[ "$linux_status" != "IN_PROGRESS" && "$windows_status" != "IN_PROGRESS" ]]; then
            break
        fi
        sleep ${E2E_STATUS_POLL_SECS:-180}
    done
    local state=success
    local description="Split E2E (Linux and Windows) succeeded"
    if [[ "$linux_status" != "SUCCEEDED" || "$windows_status" != "SUCCEEDED" ]]; then
        state=failure
        description="Split E2E failed. Linux: $linux_status, Windows: $windows_status"
    fi
    postE2EStatus "$sha" "$state" "$description" "$(batchConsoleUrl $linux_id)"
    echo "Posted $state on $sha: $description"
}
