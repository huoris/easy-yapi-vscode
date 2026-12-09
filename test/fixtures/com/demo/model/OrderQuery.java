package com.demo.model;

import com.fasterxml.jackson.annotation.JsonIgnore;
import com.fasterxml.jackson.annotation.JsonProperty;
import io.swagger.annotations.ApiModel;
import io.swagger.annotations.ApiModelProperty;

import javax.validation.constraints.NotBlank;

@ApiModel("订单查询")
public class OrderQuery {
    /** 关键字 */
    @NotBlank
    private String keyword;

    /** 订单状态 */
    private Status status;

    /** 页码 */
    @ApiModelProperty(value = "页码，从1开始", example = "1")
    private Integer pageNum;

    /** 收货地址 */
    private Address address;

    /** 内部字段，不导出 */
    @JsonIgnore
    private String internal;

    @JsonProperty("orderNo")
    private String orderNumber;
}
