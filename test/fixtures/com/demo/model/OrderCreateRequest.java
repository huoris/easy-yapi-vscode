package com.demo.model;

import com.fasterxml.jackson.annotation.JsonIgnore;
import com.fasterxml.jackson.annotation.JsonProperty;
import io.swagger.annotations.ApiModelProperty;

import javax.validation.constraints.NotBlank;
import java.math.BigDecimal;
import java.util.List;
import java.util.Map;

public class OrderCreateRequest {
    /** 订单号 */
    @NotBlank
    @JsonProperty("orderNo")
    private String orderNumber;

    /** 订单金额 */
    @ApiModelProperty(value = "订单金额", example = "99.9")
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
    @JsonIgnore
    private String secret;
}
