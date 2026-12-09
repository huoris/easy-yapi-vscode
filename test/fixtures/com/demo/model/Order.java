package com.demo.model;

import java.math.BigDecimal;
import java.util.List;
import java.util.Map;

public class Order extends BaseEntity {
    /** 订单号 */
    private String orderNo;
    /** 订单金额 */
    private BigDecimal amount;
    /** 订单状态 */
    private Status status;
    /** 订单明细 */
    private List<OrderItem> items;
    /** 标签 */
    private Map<String, Tag> tags;
    /** 收货地址 */
    private Address address;
    /** 内部字段，不导出 */
    @com.fasterxml.jackson.annotation.JsonIgnore
    private String secret;
}
