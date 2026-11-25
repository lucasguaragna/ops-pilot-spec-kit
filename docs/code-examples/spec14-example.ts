async function answerNode(state: typeof GraphState.state){
    // grava hisórico, disparava reflector

    requests.save({
        id:state.requestId,
        userId: state.userId,
        route: state.route,
        modelUsed: state.result.metrics.modelUsed,
        promptsTokens: state.result.metrics.promptTokens,
        latencyMs: state.result.metrics.latencyMs,
        status: "ok"
    })

    state.result.trace.forEach((e, seq) => traceEvents.save({
        requestId: state.requestId,
        seq,
        node: e.node,
        type: e.type,
        payload: e,
    }))
    log.info({ requestId: state.requestId, node: "resposta", type: "done", route: state.route, tokens: state.result.metrics.promptTokens})
    return state

}