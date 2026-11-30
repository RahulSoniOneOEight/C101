/**
 * Patched copy of @mercurjs/core's admin order-groups GET route.
 *
 * Stock 2.3.4 passes `q` straight to the order_group query, which only matches
 * the internal ULID. Typing "16" therefore returned the group whose id ended in
 * 16, and customer email search returned nothing. This version searches order
 * numbers, order email and customer email/phone, with exact matching for
 * numeric ids and "#G14" for a specific group.
 *
 * scripts/patch-mercur-order-search.mjs copies this file over the installed
 * @mercurjs/core route during the image build.
 */
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.GET = void 0;
const order_group_1 = require("../../../workflows/order-group");
const SEARCH_FIELDS = [
    "orders.email",
    "orders.display_id",
    "orders.customer.email",
    "orders.customer.phone",
];
const searchValues = (group) => {
    const values = [String(group.display_id ?? "")];
    for (const order of group.orders ?? []) {
        values.push(String(order.display_id ?? ""), order.email ?? "", order.customer?.email ?? "", order.customer?.phone ?? "");
    }
    return values.map((value) => String(value).toLowerCase());
};
const matchesGroup = (group, search, groupOnly) => {
    if (groupOnly) {
        return String(group.display_id) === search;
    }
    if (/^\d+$/.test(search)) {
        const value = Number(search);
        return group.display_id === value || (group.orders ?? []).some((order) => Number(order.display_id) === value);
    }
    return searchValues(group).some((candidate) => candidate.includes(search));
};
const GET = async (req, res) => {
    const { seller_id: sellerId, q, ...filterableFields } = req.filterableFields;
    const rawSearch = typeof q === "string" ? q.trim().toLowerCase() : "";
    const groupOnly = /^#?g\d+$/.test(rawSearch);
    let search = rawSearch.replace(/^#/, "");
    if (groupOnly) {
        search = search.replace(/^g/, "");
    }
    const pagination = req.queryConfig.pagination ?? {};
    const requestedSkip = pagination.skip ?? 0;
    const requestedTake = pagination.take ?? 20;
    const take = search ? 100 : requestedTake;
    const fields = Array.from(new Set([
        ...(req.queryConfig.fields ?? []),
        ...(search ? SEARCH_FIELDS : []),
    ]));
    const { result } = await (0, order_group_1.getOrderGroupsListWorkflow)(req.scope).run({
        input: {
            fields,
            variables: {
                ...filterableFields,
                skip: search ? 0 : requestedSkip,
                take,
                order: pagination.order,
            },
            sellerId: sellerId,
        },
    });
    const { rows, metadata } = result;
    if (!search) {
        res.json({
            order_groups: rows,
            count: metadata?.count ?? 0,
            offset: metadata?.skip ?? 0,
            limit: metadata?.take ?? 0,
        });
        return;
    }
    const filtered = rows.filter((group) => matchesGroup(group, search, groupOnly));
    res.json({
        order_groups: filtered.slice(requestedSkip, requestedSkip + requestedTake),
        count: filtered.length,
        offset: requestedSkip,
        limit: requestedTake,
    });
};
exports.GET = GET;
