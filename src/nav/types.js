/** Serialize a NavGraph to a plain JSON-serializable object. */
export function serializeGraph(graph) {
    return {
        nodes: graph.nodes.map((n) => ({ ...n })),
        edges: graph.edges.map((e) => ({ ...e })),
    };
}
/** Deserialize a plain JSON object into a NavGraph. */
export function deserializeGraph(json) {
    return {
        nodes: json.nodes.map((n) => ({ ...n })),
        edges: json.edges.map((e) => ({ ...e })),
    };
}
